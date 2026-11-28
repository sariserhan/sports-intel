"""Walk-forward test: for each month, fit on earlier months only, predict that month.

Compares the bookmakers' own margin-free price with fitted versions across settings, and
reports log-loss, hit rates and the profit of simple staking rules at the real prices."""
import json,sys,itertools,datetime as dt
import numpy as np
from data import load
from model import fit,predict,BOOKMAKERS
from engine import fair

TOP={"eng.1","esp.1","ita.1","ger.1","fra.1"}
LOWER={"eng.2","eng.3","esp.2","ita.2","ger.2","sco.1"}
tier=lambda lg:"top five leagues" if lg in TOP else "second tiers and Scotland" if lg in LEAGUE_LOWER else "other leagues"
LEAGUE_LOWER=LOWER
month=lambda r:r["m"]["date"][:7]
def age(rows,ref): return [(ref-dt.date.fromisoformat(r["m"]["date"][:10])).days for r in rows]

def run(rows,carry,half_life,scope,factors,test_months):
    """Predictions for every row in the test months under one setting."""
    out={}
    for tm in test_months:
        test=[r for r in rows if month(r)==tm]
        train=[r for r in rows if month(r)<tm and (scope=="both seasons" or r["m"]["season"]==test[0]["m"]["season"])]
        if len(train)<300: continue
        ref=dt.date.fromisoformat(tm+"-01")
        th=fit(train,age(train,ref),half_life,factors=factors)
        for r,p in zip(test,predict(th,test)): out[r["m"]["id"]]=p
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

if __name__=="__main__":
    data={c:load(c) for c in (0.0,0.25,0.5,0.75,1.0)}
    months=sorted({month(r) for r in data[0.5]})
    test_months=[m for m in months if m>="2025-10" and sum(month(r)==m for r in data[0.5])>=150]
    print("test months:",", ".join(test_months))
    settings=[("bookmakers only",None,None,None,None)]
    settings+=[("favourite correction only",0.5,hl,sc,False) for hl in (None,365,120) for sc in ("both seasons",)]
    settings+=[("full",c,hl,sc,True) for c in (0.0,0.25,0.5,0.75,1.0) for hl in (None,365,120) for sc in ("both seasons","this season only")]
    preds={}
    for s in settings:
        name,c,hl,sc,fa=s
        rows=data[0.5 if c is None else c]
        if name=="bookmakers only": preds[s]={r["m"]["id"]:predict(BOOKMAKERS,[r])[0] for r in rows if month(r) in test_months}
        else: preds[s]=run(rows,c,hl,sc,fa,test_months)
    base=data[0.5]
    # every setting is scored on the same matches: those every setting predicted
    common=[r for r in base if all(r["m"]["id"] in p for p in preds.values())]
    cur=[r for r in common if r["m"]["season"]==2026]
    print(f"\nscored on {len(common)} matches ({len(cur)} this season)\n")
    label=lambda s:s[0] if s[0]!="full" else f"carry {s[1]:.0%}, half-life {s[2] or 'none'}, {s[3]}"
    res=sorted(((logloss(common,preds[s]),logloss(cur,preds[s]),s) for s in settings),key=lambda t:t[1])
    print(f"{'setting':58} {'all months':>10} {'this season':>11}")
    for a,b,s in res: print(f"{label(s):58} {a:10.4f} {b:11.4f}")
    best=res[0][2] if res[0][2][0]!="bookmakers only" else res[1][2]
    book=settings[0]
    print(f"\nbest on this season: {label(best)}")
    for name,group in [("all test months",common),("this season",cur)]+[(t,[r for r in common if tier(r["m"]["league"])==t]) for t in ("top five leagues","second tiers and Scotland","other leagues")]:
        print(f"  {name:28} n={len(group):5}  bookmakers {logloss(group,preds[book]):.4f}  engine {logloss(group,preds[best]):.4f}")
    print("\nstaking 1 unit at DraftKings' price (all test months / this season):")
    for rn,rule in RULES.items():
        for s,lab in [(book,"bookmakers"),(best,"engine")]:
            if rn.startswith("home, bookmakers") and s is best: continue
            n1,r1=roi(common,preds[s],rule); n2,r2=roi(cur,preds[s],rule)
            print(f"  {rn:42} {lab:10} {n1:5} bets {r1:+6.1%}   {n2:4} bets {r2:+6.1%}")
    print("\nhit rates of the pick types you use (engine, all test months):")
    for nm,fn in [("home or draw >= 80%",lambda p:p[0]+p[1]>=.8),("draw or away >= 80%",lambda p:p[1]+p[2]>=.8),("home win >= 70%",lambda p:p[0]>=.7)]:
        g=[r for r in common if fn(preds[best][r["m"]["id"]])]
        won=sum((r["y"] in (0,1)) if "home or" in nm else (r["y"] in (1,2)) if "draw or" in nm else r["y"]==0 for r in g)
        said=np.mean([(lambda p:p[0]+p[1] if "home or" in nm else p[1]+p[2] if "draw or" in nm else p[0])(preds[best][r["m"]["id"]]) for r in g]) if g else 0
        print(f"  {nm:22} {len(g):4} picks, won {won/max(1,len(g)):.0%}, engine said {said:.0%}")
    json.dump({"best":{"carry":best[1],"half_life":best[2],"scope":best[3],"factors":best[4]}},open("walkforward_best.json","w"))
