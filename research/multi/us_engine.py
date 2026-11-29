"""Two-way engine for American sports: features from earlier games only, a logistic model on the
bookmakers' price, and a month-by-month test against the bookmakers per league.

usage: us_engine.py            walk forward per league, write weights.json, add a line to REFITS.md

The model: logit p(home win) = b·logit(q) + a + Σ c·feature, where q is the bookmakers' home
chance without the margin. Three settings are tested on months the fit has not seen:
  bookmakers only        b=1, a=0, c=0: q itself
  favourite correction   b and a fitted: do favourites win more or less often than priced?
  everything             b, a and every factor fitted, with a ridge penalty on the factors
A setting other than "bookmakers only" is kept only if it beats the bookmakers' log-loss by at
least MIN_GAIN over the tested months, the same rule as the football refit.

Seasons: ESPN's own season label. A team's form, streak and table come from this season alone;
its Elo rating carries CARRY of its distance from the league mean into the new season, because a
roster changes but not completely. Ties (rare in the NFL) are left out of fitting."""
import json,math,os,sys,datetime as dt
from collections import defaultdict
import numpy as np
from scipy.optimize import minimize

HERE=os.path.dirname(os.path.abspath(__file__))
# Elo step, home edge in rating points, whether back-to-back nights exist, games needed this season.
SPORT={"basketball":dict(K=20,HFA=100,b2b=True,min_games=5),
       "hockey":dict(K=8,HFA=40,b2b=True,min_games=5),
       "football":dict(K=20,HFA=50,b2b=False,min_games=3),
       "baseball":dict(K=4,HFA=24,b2b=False,min_games=10)}
CARRY=0.67
FEATURES=["elo","rest","b2b_home","b2b_away","form","streak","top5_v_bottom5","bottom5_v_top5"]
PRO_TABLE=40          # top 5 v bottom 5 only in leagues this small; a college table has hundreds
RIDGE=2.0; MIN_GAIN=0.001; TEST_MONTHS=6

def fair2(h,a):
    """Margin-free home and away chances from two decimal prices, by the power method."""
    r=[1/h,1/a]
    if sum(r)<=1: t=sum(r); return r[0]/t,r[1]/t
    lo,hi=1.0,4.0
    for _ in range(60):
        k=(lo+hi)/2
        lo,hi=(k,hi) if sum(x**k for x in r)>1 else (lo,k)
    k=(lo+hi)/2; q=[x**k for x in r]; t=sum(q); return q[0]/t,q[1]/t

def _signed_run(results):
    s=0
    for r in reversed(results):
        if r==0.5 or (s and (r==1)!=(s>0)): break
        s+=1 if r==1 else -1
    return s

def features(games):
    """Yield (game, features, context) for every game, played or not, once both sides have the
    sport's minimum games this season. Results update the state only after the game is yielded.
    context: rank (home, away, teams) or None, form strings, rest days."""
    order=sorted(games,key=lambda g:g["date"])
    elo={}; season_now={}; hist=defaultdict(list); last={}
    for g in order:
        lg=g["league"]; sp=SPORT[g["sport"]]; s=g["season"]
        if season_now.get(lg)!=s:
            ratings=[r for (l,_),r in elo.items() if l==lg]; mean=sum(ratings)/len(ratings) if ratings else 1500.0
            for k in [k for k in elo if k[0]==lg]: elo[k]=mean+CARRY*(elo[k]-mean)
            season_now[lg]=s
        H,A=(lg,g["hid"]),(lg,g["aid"])
        for k in (H,A): elo.setdefault(k,1500.0)
        h,a=hist[(lg,s,g["hid"])],hist[(lg,s,g["aid"])]
        when=dt.datetime.fromisoformat(g["date"].replace("Z","+00:00"))
        rest={v:min((when-last[k]).total_seconds()/86400,7.0) if k in last else 7.0 for v,k in (("home",H),("away",A))}
        if len(h)>=sp["min_games"] and len(a)>=sp["min_games"]:
            table=sorted(((sum(r)/len(r),k[2]) for k,r in hist.items() if k[0]==lg and k[1]==s and len(r)>=1),reverse=True)
            rank={t:i+1 for i,(_,t) in enumerate(table)}; n=len(table); rh,ra=rank[g["hid"]],rank[g["aid"]]
            small=n<=PRO_TABLE
            edge=0 if g.get("neutral") else sp["HFA"]
            f={"elo":(elo[H]+edge-elo[A])/100,
               "rest":(rest["home"]-rest["away"])/7,
               "b2b_home":1.0 if sp["b2b"] and rest["home"]<=1.2 else 0.0,
               "b2b_away":1.0 if sp["b2b"] and rest["away"]<=1.2 else 0.0,
               "form":sum(h[-10:])/len(h[-10:])-sum(a[-10:])/len(a[-10:]),
               "streak":(_signed_run(h)-_signed_run(a))/5,
               "top5_v_bottom5":1.0 if small and rh<=5 and ra>n-5 else 0.0,
               "bottom5_v_top5":1.0 if small and ra<=5 and rh>n-5 else 0.0}
            wl=lambda r:"".join("W" if x==1 else "L" if x==0 else "T" for x in r[-5:])
            yield g,f,{"rank":(rh,ra,n) if small else None,"form":{"home":wl(h),"away":wl(a)},"rest":rest,
                       "run":{"home":_signed_run(h),"away":_signed_run(a)}}
        if g.get("hs") is None: continue
        res=1.0 if g["hs"]>g["as"] else 0.0 if g["hs"]<g["as"] else 0.5
        h.append(res); a.append(1-res); last[H]=last[A]=when
        edge=0 if g.get("neutral") else sp["HFA"]
        exp=1/(1+10**(-(elo[H]+edge-elo[A])/400))
        step=sp["K"]*(1+math.log1p(abs(g["hs"]-g["as"])))*(res-exp)
        elo[H]+=step; elo[A]-=step

def logit(p): p=min(max(p,1e-6),1-1e-6); return math.log(p/(1-p))

def rows(games,odds):
    out=[]
    for g,f,c in features(games):
        o=odds.get(g["id"])
        if g.get("hs") is None or not o or g["hs"]==g["as"]: continue
        out.append({"g":g,"f":f,"q":fair2(o["H"],o["A"])[0],"y":1 if g["hs"]>g["as"] else 0})
    return out

def _matrix(rs,use):
    X=np.array([[r["f"][k] for k in use] for r in rs]).reshape(len(rs),len(use))
    L=np.array([logit(r["q"]) for r in rs]); y=np.array([r["y"] for r in rs]); return X,L,y

def fit(rs,use):
    """theta = [b, a, c...]; ridge on the factors only."""
    X,L,y=_matrix(rs,use)
    def loss(t):
        z=t[0]*L+t[1]+(X@t[2:] if use else 0); p=1/(1+np.exp(-z)); p=np.clip(p,1e-9,1-1e-9)
        return -np.mean(y*np.log(p)+(1-y)*np.log(1-p))+RIDGE*np.sum(t[2:]**2)/len(rs)
    return minimize(loss,np.r_[1.0,0.0,np.zeros(len(use))],method="L-BFGS-B").x

def predict(theta,f,q,use):
    z=theta[0]*logit(q)+theta[1]+sum(c*f[k] for c,k in zip(theta[2:],use)); return 1/(1+math.exp(-z))

def logloss(ps,ys): return -sum(math.log(p if y else 1-p) for p,y in zip(ps,ys))/len(ys)

SETTINGS={"bookmakers only":None,"favourite correction":[],"everything":FEATURES}

def walk_forward(rs,min_rows):
    """Test the last TEST_MONTHS months with at least min_rows games, each fitted on all earlier games."""
    by=defaultdict(list)
    for r in rs: by[r["g"]["date"][:7]].append(r)
    months=[m for m in sorted(by) if len(by[m])>=min_rows and sum(len(by[x]) for x in by if x<m)>=300][-TEST_MONTHS:]
    preds={k:[] for k in SETTINGS}; ys=[]
    for m in months:
        train=[r for r in rs if r["g"]["date"][:7]<m]; test=by[m]; ys+=[r["y"] for r in test]
        for k,use in SETTINGS.items():
            if use is None: preds[k]+=[r["q"] for r in test]
            else: t=fit(train,use); preds[k]+=[predict(t,r["f"],r["q"],use) for r in test]
    return months,({k:logloss(p,ys) for k,p in preds.items()} if ys else {}),len(ys)

def main():
    os.chdir(HERE)
    games=json.load(open("games.json")); odds=json.load(open("odds.json"))
    from us_games import LEAGUES
    out={}; lines=[]
    for lg in LEAGUES:
        rs=rows([g for g in games if g["league"]==lg],odds)
        min_rows=40 if LEAGUES[lg][0]=="football" else 100
        months,ll,n=walk_forward(rs,min_rows)
        if len(months)<3:
            out[lg]={"setting":"bookmakers only","features":[],"theta":[1.0,0.0],"tested_months":months,"tested_games":n,"log_loss":ll,
                     "note":"fewer than 3 months to test: bookmakers only"}
            lines.append(f"{lg}: {len(rs)} priced games, not enough months to test, bookmakers only"); continue
        best=min((k for k in SETTINGS if k!="bookmakers only"),key=lambda k:ll[k])
        keep=best if ll["bookmakers only"]-ll[best]>=MIN_GAIN else "bookmakers only"
        use=SETTINGS[keep]
        theta=[1.0,0.0] if use is None else [float(x) for x in fit(rs,use)]
        out[lg]={"setting":keep,"features":use or [],"theta":theta,"tested_months":months,"tested_games":n,"log_loss":{k:round(v,4) for k,v in ll.items()}}
        lines.append(f"{lg}: {n} games over {months[0]}..{months[-1]}; "+", ".join(f"{k} {v:.4f}" for k,v in ll.items())+f" -> {keep}")
    json.dump({"refitted":dt.date.today().isoformat(),"leagues":out},open("weights.json","w"),indent=1)
    with open("REFITS.md","a") as f:
        if os.path.getsize("REFITS.md")==0: f.write("# American sports refits\n\nOne block per refit: log-loss on unseen months, lower is better.\n")
        f.write(f"\n## {dt.date.today().isoformat()}\n\n"+"\n".join(f"- {l}" for l in lines)+"\n")
    print("\n".join(lines))

if __name__=="__main__": main()
