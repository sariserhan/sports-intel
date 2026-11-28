"""Walk-forward test: for each month, fit on earlier months only, predict that month.

Compares the bookmakers' own margin-free price with fitted versions across settings, and
reports log-loss, hit rates and the profit of simple staking rules at the real prices."""
import json,sys,itertools,datetime as dt
import numpy as np
from data import load
from model import fit,predict,BOOKMAKERS
from engine import fair,TABLE_FEATURES,STAT_FEATURES,FEATURES

TOP={"eng.1","esp.1","ita.1","ger.1","fra.1"}
LOWER={"eng.2","eng.3","esp.2","ita.2","ger.2","sco.1"}
tier=lambda lg:"top five leagues" if lg in TOP else "second tiers and Scotland" if lg in LEAGUE_LOWER else "other leagues"
LEAGUE_LOWER=LOWER
month=lambda r:r["m"]["date"][:7]
def age(rows,ref): return [(ref-dt.date.fromisoformat(r["m"]["date"][:10])).days for r in rows]

def run(rows,half_life,scope,use,test_months):
    """Predictions for every row in the test months under one setting."""
    out={}
    for tm in test_months:
        test=[r for r in rows if month(r)==tm]
        train=[r for r in rows if month(r)<tm and (scope=="both seasons" or r["m"]["season"]==test[0]["m"]["season"])]
        if len(train)<300: continue
        ref=dt.date.fromisoformat(tm+"-01")
        th=fit(train,age(train,ref),half_life,use=list(use))
        for r,p in zip(test,predict(th,test,use)): out[r["m"]["id"]]=p
    return out

def logloss(rows,pred): return float(np.mean([-np.log(pred[r["m"]["id"]][r["y"]]) for r in rows]))
def roi(rows,pred,rule):
    stake=ret=0
    for r in rows:
        p=pred[r["m"]["id"]]; q=fair(r["odds"]); o=[r["odds"]["H"],r["odds"]["D"],r["odds"]["A"]]
        for k in rule(r,p,q,o):
            stake+=1; ret+=o[k] if r["y"]==k else 0
    return stake,(ret-stake)/stake if stake else 0.0
RULES={
 "home, bookmakers >= 65%":lambda r,p,q,o:[0] if q[0]>=.65 else [],
 "home, engine >= 65%":lambda r,p,q,o:[0] if p[0]>=.65 else [],
 "home, top 5 v bottom 5, engine >= 60%":lambda r,p,q,o:[0] if r["f"]["top5_v_bottom5"] and p[0]>=.6 else [],
 "any result, engine x price >= 1.05":lambda r,p,q,o:[k for k in range(3) if p[k]*o[k]>=1.05],
}

SETS={"favourite correction":[],"table factors":TABLE_FEATURES,"match statistics":STAT_FEATURES,"everything":FEATURES}

if __name__=="__main__":
    data={c:load(c) for c in (0.0,0.5,1.0)}
    base=data[0.5]
    months=sorted({month(r) for r in base})
    test_months=[m for m in months if m>="2025-10" and sum(month(r)==m for r in base)>=150]
    print("test months:",", ".join(test_months))
    settings=[("bookmakers only",0.5,None,None,None)]
    settings+=[(name,0.5,hl,sc,tuple(use)) for name,use in SETS.items() for hl in (None,365) for sc in ("both seasons","this season only")]
    settings+=[("everything",c,None,"both seasons",tuple(FEATURES)) for c in (0.0,1.0)]
    preds={}
    for s in settings:
        name,c,hl,sc,use=s
        rows=data[c]
        if use is None: preds[s]={r["m"]["id"]:p for r,p in zip(rows,predict(BOOKMAKERS,rows)) if month(r) in test_months}
        else: preds[s]=run(rows,hl,sc,use,test_months)
    common=[r for r in base if all(r["m"]["id"] in p for p in preds.values())]
    cur=[r for r in common if r["m"]["season"]==max(x["m"]["season"] for x in common)]
    print(f"\nscored on {len(common)} matches ({len(cur)} this season)\n")
    label=lambda s:s[0] if s[4] is None else f"{s[0]}, carry {s[1]:.0%}, half-life {s[2] or 'none'}, {s[3]}"
    res=sorted(((logloss(common,preds[s]),logloss(cur,preds[s]),s) for s in settings),key=lambda t:t[0])
    print(f"{'setting':74} {'all months':>10} {'this season':>11}")
    for a,b,s in res: print(f"{label(s):74} {a:10.4f} {b:11.4f}")
    book=settings[0]; best=next(s for _,_,s in res if s is not book)
    print(f"\nbest fitted setting over all months: {label(best)}")
    for name,group in [("all test months",common),("this season",cur)]+[(t,[r for r in common if tier(r["m"]["league"])==t]) for t in ("top five leagues","second tiers and Scotland","other leagues")]:
        print(f"  {name:28} n={len(group):5}  bookmakers {logloss(group,preds[book]):.4f}  best {logloss(group,preds[best]):.4f}")
    print("\nstaking 1 unit at DraftKings' price (all test months / this season):")
    for rn,rule in RULES.items():
        for s,lab in [(book,"bookmakers"),(best,"engine")]:
            if rn.startswith("home, bookmakers") and s is best: continue
            n1,r1=roi(common,preds[s],rule); n2,r2=roi(cur,preds[s],rule)
            print(f"  {rn:42} {lab:10} {n1:5} bets {r1:+6.1%}   {n2:4} bets {r2:+6.1%}")
    # what the statistics say on their own, without the price: are they informative at all?
    from model import fit as _fit, predict as _predict
    print("\nfitted on everything (Aug 2025 to now), per factor, home-win term:")
    th=_fit(base,use=FEATURES); nf=len(FEATURES)
    for k,cH,cA in zip(FEATURES,th[3:3+nf],th[3+nf:]): print(f"  {k:16} home {cH:+.3f}  away {cA:+.3f}")
