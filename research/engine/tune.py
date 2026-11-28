import json,math
from engine import *
from collect import LEAGUES
matches=json.load(open("matches.json")); odds=json.load(open("odds.json")); params={k:tuple(v) for k,v in json.load(open("params.json"))["params"].items()}
rows=[]
for m,x in features(matches,set(LEAGUES)):
    if m.get("hs") is None or not odds.get(m["id"]): continue
    y=0 if m["hs"]>m["as"] else 1 if m["hs"]==m["as"] else 2; o=odds[m["id"]]; rows.append((m,x,y,(o["h"],o["d"],o["a"])))
train=[r for r in rows if r[0]["date"]<"2026-11-01"]; test=[r for r in rows if r[0]["date"]>="2026-11-01"]
def probs(r,w):
    t=sum(w.values()); out=[0,0,0]
    for f,v in w.items():
        if not v: continue
        p=r[3] if f=="market" else ologit(r[1][f],*params[f])
        for i in range(3): out[i]+=v/t*p[i]
    return out
ll=lambda w,d:float("inf") if not sum(w.values()) else -sum(math.log(probs(r,w)[r[2]]) for r in d)/len(d)
SKIP=1
print("bookmaker share, rest split in your ratios -> test log-loss")
for share in [100,90,80,70,60,50,40,20]:
    w={k:v*(100-share)/80 for k,v in WEIGHTS.items() if k!="market"}; w["market"]=share
    print(f"  {share:3}%  train {ll(w,train):.4f}  test {ll(w,test):.4f}")
# coordinate search on train only
w={k:(80 if k=="market" else 2.5) for k in WEIGHTS}
for sweep in range(4):
    for f in WEIGHTS:
        best=min([0,1,2.5,5,10,15,20,40,60,80,100],key=lambda v:ll({**w,f:v},train)); w[f]=best
t=sum(w.values()); print("\nfitted on Aug-Oct:",{k:round(v/t*100) for k,v in w.items() if v}, f"test {ll(w,test):.4f}")
json.dump({k:v/t for k,v in w.items()},open("fitted_weights.json","w"))
# the user's idea: top-5 home v bottom-5 away
def sub(d): return [r for r in d if r[1]["_rank"][0]<=5 and r[1]["_rank"][1]>r[1]["_rank"][2]-5]
for name,d in [("Aug-Oct",sub(train)),("Nov",sub(test)),("all",sub(rows))]:
    n=len(d); won=sum(r[2]==0 for r in d); drew=sum(r[2]==1 for r in d); mk=sum(r[3][0] for r in d)
    print(f"top5 home v bottom5 away {name:7}: {n} games, home won {won} ({won/n*100:.0f}%), drew {drew} ({drew/n*100:.0f}%), bookmakers said {mk/n*100:.0f}%")
# by how strong the favourite was
print("\nall games: bookmaker home-win chance band -> how often the home side won")
for lo,hi in [(.5,.6),(.6,.7),(.7,.8),(.8,1)]:
    d=[r for r in rows if lo<=r[3][0]<hi]; print(f"  {lo:.0%}-{hi:.0%}: {len(d)} games, won {sum(r[2]==0 for r in d)/len(d)*100:.0f}%, bookmakers said {sum(r[3][0] for r in d)/len(d)*100:.0f}%")
    d2=sub(d)
    if d2: print(f"      of which top5 v bottom5: {len(d2)} games, won {sum(r[2]==0 for r in d2)/len(d2)*100:.0f}%, bookmakers said {sum(r[3][0] for r in d2)/len(d2)*100:.0f}%")
# losing streaks and hot form on the home favourite
fav=[r for r in rows if r[3][0]>=.55]
for label,cond in [("home fav on 3+ loss streak",lambda r:r[1]["streak"]<=-3 and True),("home fav, form edge negative",lambda r:r[1]["form"]<0),("home fav, form edge strongly positive",lambda r:r[1]["form"]>2)]:
    d=[r for r in fav if cond(r)]
    if d: print(f"{label:40}: {len(d)} games, won {sum(r[2]==0 for r in d)/len(d)*100:.0f}%, bookmakers said {sum(r[3][0] for r in d)/len(d)*100:.0f}%")
