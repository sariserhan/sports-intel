"""Optional live residual fit. Inputs are recorded with the original forecast, never backfilled."""
import numpy as np
from scipy.special import softmax
from scipy.optimize import minimize
from .engine import losses,norm

FIELDS=("movement_home","movement_draw","movement_away","draw_market","sharp_gap","availability","absence",
        "travel","new_coach","confirmed","keeper_changed","replacement","minutes14","shape_changed","missing_value")


def signals(g,x,peer,sharp):
    values={k:float(v) for k,v in x.items() if k[2:] in
            ("minutes14","load14","tactics","replacement","depth","missing_value","keeper_changed","shape_changed","rest")}
    values.update(availability=g.get("news",0),absence=g.get("absence",0),confirmed=int(g["confirmed"]),
                  draw_market=g["market"][1])
    for i,s in enumerate(("home","draw","away")):
        values["movement_"+s]=g["market"][i]-g["opening"][i]
    if sharp:
        values["sharp_gap"]=sharp[0]-g["market"][0]
    for k in ("keeper_changed","replacement","minutes14","shape_changed","missing_value"):
        if "h_"+k in x and "a_"+k in x:
            values[k]=x["h_"+k]-x["a_"+k]
    for k,v in (peer or {}).get("context",{}).items():
        if k in ("travel","new_coach") and v is not None:
            values[k]=float(v)
    return values


def design(rows,params):
    return np.clip(np.array([[(r.get(k,mu)-mu)/sd for k,mu,sd in params] for r in rows]),-3,3)


def fit_context(past, fields=FIELDS):
    rows=sorted([r for r in past if "signals" in r and "settled" in r],key=lambda r:r["settled"])
    if len(rows)<500:
        return None
    check=rows[-150:]
    train=[r for r in rows[:-150] if r["settled"]<min(v["issued"] for v in check)]
    if len(train)<300:
        return None
    params=[]
    for k in fields:
        a=[r["signals"][k] for r in train if k in r["signals"]]
        if len(a)>=150 and np.std(a)>1e-6:
            params.append((k,np.mean(a),np.std(a)))
    if not params:
        return None
    x=design([r["signals"] for r in train],params)
    offsets=np.log(norm([r["models"]["pool"] for r in train]))
    y=np.array([r["result"] for r in train])
    def objective(w):
        p=softmax(offsets+x@w.reshape(-1,3),axis=1)
        return losses(p,y).sum()+100*(w@w), (x.T@(p-np.eye(3)[y])).ravel()+200*w
    fit=minimize(objective,np.zeros(3*len(params)),jac=True,method="L-BFGS-B")
    if not fit.success:
        return None
    model=(params,fit.x.reshape(-1,3))
    raw=[r["models"]["pool"] for r in check]
    corrected=[adjust(p,r["signals"],model) for p,r in zip(raw,check)]
    y=np.array([r["result"] for r in check])
    diff=losses(corrected,y)-losses(raw,y)
    return model if diff.mean()+1.96*diff.std()/np.sqrt(len(diff))<0 else None


def adjust(p,fields,model):
    if model is None:
        return p
    params,w=model
    return norm(softmax(np.log(p)+np.clip(design([fields],params)[0]@w,-.2,.2)))
