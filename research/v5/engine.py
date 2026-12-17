"""Deterministic shadow fits. Native model formats only, never unpickle a workflow cache."""
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
import base64
import numpy as np
from scipy.special import expit, logit, softmax
from scipy.stats import skellam
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
import lightgbm as lgb
from catboost import CatBoostClassifier
from analyst.v4_features import matrix
from .features import SEED, VERSION, digest

METHODS = ("raw","platt","isotonic","multiclass")
GROUPS = {
    "league": {"league_rate","league_home","league_strength","league_draw","league_margin","competition","new_to_league"},
    "form": {"similar","attack_delta","defence_delta","schedule","form","venue_form","draws"},
    "players": {"attack","midfield","defence","keeper","minutes14","depth","rotation","chemistry","save_rate","suspended_proxy"},
    "shots": {"quality","conversion","proxy_xg","proxy_xga","observed_xg","observed_xga","shots_for","sot_for"},
    "table": {"ppg","rank","progress","gap_fourth","gap_top","gap_drop"},
}
PRIOR = dict(lightgbm=.42,catboost=.42,bayes=.04,elo=.04,draw=.08)


def norm(p):
    a = np.asarray(p, float)
    if a.shape[-1] != 3 or not np.isfinite(a).all() or (a<0).any() or (a.sum(axis=-1)<=0).any():
        raise ValueError("invalid probability vector")
    a = np.maximum(a, 1e-7)
    return a/a.sum(axis=-1,keepdims=True)


def losses(p,y):
    return -np.log(norm(p)[np.arange(len(y)),y])


def calibrators(p, y):
    p = norm(p)
    y = np.asarray(y)
    if min(Counter(y).get(i,0) for i in range(3)) < 25:
        return {"raw":None}
    result = {"raw":None,"isotonic":[],"platt":[]}
    for i in range(3):
        binary = (y==i).astype(int)
        iso = IsotonicRegression(out_of_bounds="clip").fit(p[:,i],binary)
        result["isotonic"].append([iso.X_thresholds_.tolist(),iso.y_thresholds_.tolist()])
        fit = LogisticRegression(C=.25).fit(logit(p[:,i,None]), binary)
        result["platt"].append([float(fit.coef_[0,0]),float(fit.intercept_[0])])
    fit = LogisticRegression(C=.1,max_iter=500).fit(np.log(p),y)
    result["multiclass"] = [fit.coef_.tolist(),fit.intercept_.tolist()]
    return result


def apply(p,method,params):
    p = norm(p)
    if method == "raw":
        return p
    if method == "multiclass":
        return norm(softmax(np.log(p)@np.array(params[0]).T+params[1],axis=1))
    return norm(np.column_stack([np.interp(p[:,i],a,b) if method=="isotonic" else
                                 expit(a*logit(p[:,i])+b) for i,(a,b) in enumerate(params)]))


def weights(scores,y):
    # Paired out-of-time losses, shrunk toward priors on small samples.
    risk = np.array([losses(scores[k],y).mean() for k in PRIOR])
    w = softmax(np.log(list(PRIOR.values()))-min(45,len(y)/80)*(risk-risk.min()))
    return dict(zip(PRIOR,w.tolist()))


def pool(scores,w):
    return norm(softmax(sum(w[k]*np.log(norm(scores[k])) for k in w),axis=1))


def draw_adjust(p,d):
    share = p[:,0]/(p[:,0]+p[:,2])
    return norm(np.column_stack([(1-d)*share,d,(1-d)*(1-share)]))


def fit_base(rows,omit=None):
    keys = sorted(k for k in set().union(*(x.keys() for _,x,_ in rows))
                  if k.removeprefix("h_").removeprefix("a_") not in GROUPS.get(omit,set()))
    x = matrix([r[1] for r in rows],keys)
    y = np.array([r[2] for r in rows])
    leagues = np.array([m["league"] for m,_,_ in rows])
    def tree(features,target,rounds=90,leaves=12):
        return lgb.LGBMClassifier(n_estimators=rounds,learning_rate=.045,num_leaves=leaves,
            min_child_samples=70,reg_lambda=10,n_jobs=2,random_state=SEED,verbosity=-1,
            deterministic=True,force_col_wise=True).fit(features,target).booster_.model_to_string()
    local = {}
    for lg,n in Counter(leagues).items():
        if n>=1200 and omit!="league" and min(Counter(y[leagues==lg]).values())>=100 and len(set(y[leagues==lg]))==3:
            local[lg] = tree(x[leagues==lg],y[leagues==lg],45,5)
    cat = CatBoostClassifier(iterations=105,depth=5,learning_rate=.06,l2_leaf_reg=8,random_seed=SEED,
                              thread_count=2,verbose=False,allow_writing_files=False).fit(x,y)
    with TemporaryDirectory() as d:
        path = Path(d)/"cat.cbm"
        cat.save_model(str(path))
        packed = base64.b64encode(path.read_bytes()).decode()
    return dict(keys=keys,light=tree(x,y),cat=packed,local=local,draw=tree(x,(y==1).astype(int),55,6),
                prior=norm(np.bincount(y,minlength=3)).tolist(), n=len(rows))


def components(base,rows):
    fs = [r[1] for r in rows]
    x = matrix(fs,base["keys"])
    def predict(model,a):
        return lgb.Booster(model_str=model).predict(a,num_threads=2)
    light = predict(base["light"],x)
    leagues = np.array([r[0]["league"] for r in rows])
    for lg,model in base["local"].items():
        mask = leagues==lg
        if mask.any():
            light[mask] = .85*light[mask]+.15*predict(model,x[mask])
    with TemporaryDirectory() as d:
        path = Path(d)/"cat.cbm"
        path.write_bytes(base64.b64decode(base["cat"]))
        cat = CatBoostClassifier().load_model(str(path)).predict_proba(x,thread_count=2)
    h = np.array([(f["h_venue_for"]+f["a_venue_against"])/2 for f in fs])
    a = np.array([(f["a_venue_for"]+f["h_venue_against"])/2 for f in fs])
    bayes = np.column_stack([skellam.sf(0,h,a),skellam.pmf(0,h,a),skellam.cdf(-1,h,a)])
    home = expit(np.array([f["elo"]+60 for f in fs])*np.log(10)/400)
    draw = base["prior"][1]
    elo = np.column_stack([home*(1-draw),np.full(len(x),draw),(1-home)*(1-draw)])
    return dict(lightgbm=light,catboost=cat,bayes=bayes,elo=elo,
                draw=draw_adjust((light+cat)/2,predict(base["draw"],x)),baseline=np.tile(base["prior"],(len(x),1)))


def fit(rows,omit=None):
    # Three disjoint periods: base fit, ensemble fit, calibration fit + selection.
    n = min(4200,len(rows)//4)
    if n<300:
        raise ValueError("insufficient archive")
    base = fit_base(rows[:-n],omit)
    val = rows[-n:]
    scores = components(base,val)
    y = np.array([r[2] for r in val])
    split = n//3
    w = weights({k:v[:split] for k,v in scores.items()},y[:split])
    raw = pool(scores,w)
    cal = calibrators(raw[split:2*split],y[split:2*split])
    check = slice(2*split,None)
    risk = {k:float(losses(apply(raw[check],k,v),y[check]).mean()) for k,v in cal.items()}
    best = min(risk,key=risk.get)
    if risk[best]+.001>=risk["raw"]:
        best="raw"
    local = {}
    for league,count in Counter(m["league"] for m,_,_ in val).items():
        if count<450:
            continue
        mask = np.array([m["league"]==league for m,_,_ in val])
        train = mask & (np.arange(n)<2*split)
        test = mask & ~train
        if test.sum()<100 or train.sum()<300:
            continue
        candidate = calibrators(raw[train],y[train]).get("multiclass")
        if candidate:
            diff = losses(apply(raw[test],"multiclass",candidate),y[test])-losses(apply(raw[test],best,cal[best]),y[test])
            if diff.mean()+1.96*diff.std()/np.sqrt(len(diff))<0:
                local[league]=candidate
    return dict(version=VERSION, seed=SEED, base=base, weights=w, calibration=cal, selected=best,
                leagueCalibration=local,loss=risk,through=rows[-1][0]["date"],fingerprint=digest(rows))


def predict(model,rows):
    if model["version"]!=VERSION:
        raise ValueError("unsupported V5 artifact")
    s = components(model["base"],rows)
    raw = pool(s,model["weights"])
    for name,params in model["calibration"].items():
        s[name]=apply(raw,name,params)
    s["V5"]=s[model["selected"]].copy()
    for lg,params in model["leagueCalibration"].items():
        mask = np.array([m["league"]==lg for m,_,_ in rows])
        if mask.any():
            s["V5"][mask]=apply(raw[mask],"multiclass",params)
    return s


def explain(base, rows):
    """Global LightGBM class margin contributions. Excludes the intercept and other experts."""
    keys=base["keys"]
    inputs=matrix([r[1] for r in rows],keys)
    booster=lgb.Booster(model_str=base["light"])
    parts=booster.predict(inputs,pred_contrib=True,num_threads=2).reshape(len(rows),3,len(keys)+1)
    return [[[(keys[j],float(values[j])) for j in np.argsort(-abs(values[:-1]))[:3]]
             for values in row] for row in parts]
