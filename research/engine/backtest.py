import json,math,sys
from engine import *
from collect import LEAGUES
matches=json.load(open("matches.json")); odds=json.load(open("odds.json"))
rows=[]
for m,x in features(matches,set(LEAGUES)):
    if m.get("hs") is None or not odds.get(m["id"]): continue
    y=0 if m["hs"]>m["as"] else 1 if m["hs"]==m["as"] else 2
    o=odds[m["id"]]; rows.append((m,x,y,(o["h"],o["d"],o["a"])))
train=[r for r in rows if r[0]["date"]<"2026-11-01"]; test=[r for r in rows if r[0]["date"]>="2026-11-01"]
print("train",len(train),"test",len(test))
params={}
for f in FACTORS:
    params[f]=fit([(r[1][f],r[2]) for r in train]); print(f"{f:9} slope {params[f][0]:+.3f}")
def probs(r,weights):
    tot=sum(weights.values()); out=[0,0,0]
    for f,w in weights.items():
        p=r[3] if f=="market" else ologit(r[1][f],*params[f])
        for i in range(3): out[i]+=w/tot*p[i]
    return out
def report(name,weights,data):
    ll=-sum(math.log(probs(r,weights)[r[2]]) for r in data)/len(data)
    br=sum(sum((probs(r,weights)[i]-(1 if r[2]==i else 0))**2 for i in range(3)) for r in data)/len(data)
    # betting style: home win when the engine says >= 60%
    picks=[(probs(r,weights)[0],r) for r in data if probs(r,weights)[0]>=0.6]
    hit=sum(1 for p,r in picks if r[2]==0)
    exp=sum(p for p,_ in picks)
    print(f"{name:34} log-loss {ll:.4f}  brier {br:.4f}  home>=60%: {len(picks):3} picks, won {hit} ({hit/max(1,len(picks))*100:.0f}%), engine said {exp/max(1,len(picks))*100:.0f}%")
json.dump({"params":params},open("params.json","w"))
for data,label in [(test,"TEST (Nov, unseen)")]:
    print("\n"+label)
    report("bookmakers only",{"market":1},data)
    report("your weights (bookmakers 20%)",WEIGHTS,data)
    report("old: bookmakers 70% + goals 30%",{"market":70,"goals":30},data)
    report("no bookmakers at all",{k:v for k,v in WEIGHTS.items() if k!="market"},data)
    for f in FACTORS: report(f"  {f} alone",{f:1},data)
