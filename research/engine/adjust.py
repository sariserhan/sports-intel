"""Home-win chance = bookmakers' chance, moved by factor adjustments fitted on Aug-Oct, tested on Nov."""
import json,math
from engine import features,sig
from collect import LEAGUES
matches=json.load(open("matches.json")); odds=json.load(open("odds.json"))
rows=[]
for m,x in features(matches,set(LEAGUES)):
    if m.get("hs") is None or not odds.get(m["id"]): continue
    o=odds[m["id"]]; rh,ra,n=x["_rank"]
    f={"top5_v_bottom5":1.0 if rh<=5 and ra>n-5 else 0.0,
       "home_lost3":1.0 if x["streak"]<=-3 else 0.0,      # streak is home minus away; <=-3 is mostly the home side losing
       "form":x["form"]/3,"venue":x["venue"]/3,"elo":x["elo"]/3,"rest":x["rest"]/7,"table":x["table"]/3}
    rows.append((m,f,1 if m["hs"]>m["as"] else 0,o["h"]))
NAMES=["top5_v_bottom5","home_lost3","form","venue","elo","rest","table"]
logit=lambda p:math.log(p/(1-p))
def pred(w,r,use): return sig(w["a"]+w["b"]*logit(r[3])+sum(w[k]*r[1][k] for k in use))
def fit(data,use,l2=2.0):
    w={"a":0.0,"b":1.0,**{k:0.0 for k in use}}
    for it in range(3000):
        g={k:0.0 for k in w}
        for r in data:
            e=r[2]-pred(w,r,use); g["a"]+=e; g["b"]+=e*logit(r[3])
            for k in use: g[k]+=e*r[1][k]
        for k in w: w[k]+=0.5*(g[k]-(l2*w[k] if k in use else 0))/len(data)
    return w
LL=lambda w,d,use:-sum(math.log(pred(w,r,use) if r[2] else 1-pred(w,r,use)) for r in d)/len(d)
train=[r for r in rows if r[0]["date"]<"2026-11-01"]; test=[r for r in rows if r[0]["date"]>="2026-11-01"]
base=-sum(math.log(r[3] if r[2] else 1-r[3]) for r in test)/len(test)
print(f"home-win log-loss on Nov: bookmakers as they are {base:.4f}")
w0=fit(train,[]); print(f"  bookmakers recalibrated (fav. bias only)  {LL(w0,test,[]):.4f}   a={w0['a']:+.2f} b={w0['b']:.2f}")
for k in NAMES:
    w=fit(train,[k]); print(f"  + {k:15} {LL(w,test,[k]):.4f}   weight {w[k]:+.2f}")
wall=fit(train,NAMES); print(f"  + all factors      {LL(wall,test,NAMES):.4f}  ",{k:round(wall[k],2) for k in wall})
keep=["top5_v_bottom5","home_lost3","form"]
wk=fit(train,keep); print(f"  + {keep}  {LL(wk,test,keep):.4f}  ",{k:round(wk[k],2) for k in wk})
wfinal=fit(rows,keep); json.dump({"use":keep,"w":wfinal},open("adjust_weights.json","w"))
print("\nfitted on all games:",{k:round(v,2) for k,v in wfinal.items()})
for p in [0.55,0.65,0.75,0.85]:
    r=lambda f:(None,{**{k:0 for k in NAMES},**f},0,p)
    print(f"  bookmakers {p:.0%} -> plain {pred(wfinal,r({}),keep):.0%}, top5 v bottom5 {pred(wfinal,r({'top5_v_bottom5':1}),keep):.0%}, home lost 3 in a row {pred(wfinal,r({'home_lost3':1}),keep):.0%}, form edge +1 {pred(wfinal,r({'form':1}),keep):.0%}")
# what the user's style would have scored: home-win picks >= 65% on Nov
for name,fn in [("bookmakers",lambda r:r[3]),("adjusted",lambda r:pred(wk,r,keep))]:
    d=[r for r in test if fn(r)>=0.65]; print(f"Nov home picks >=65% by {name:10}: {len(d)} picks, won {sum(r[2] for r in d)} ({sum(r[2] for r in d)/max(1,len(d))*100:.0f}%), said {sum(fn(r) for r in d)/max(1,len(d))*100:.0f}%")
