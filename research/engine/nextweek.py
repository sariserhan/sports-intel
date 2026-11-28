import json,math,concurrent.futures as cf
from engine import sig
from collect import odds as fetch_odds
W=json.load(open("adjust_weights.json")); w=W["w"]
L=json.load(open("/home/ssari/projects/sports-intel/research/manual/2026-12-next-week-top5-v-bottom5.json"))["picks"]
logit=lambda p:math.log(p/(1-p))
with cf.ThreadPoolExecutor(8) as ex: got=list(ex.map(lambda p:fetch_odds({"league":p["league"],"id":p["espn_event"]}),L))
out=[]
for p,o in zip(L,got):
    if o:
        adj=sig(w["a"]+w["b"]*logit(o["h"])+w["top5_v_bottom5"]*1)   # every game here is top 5 v bottom 5
        out.append({**p,"bookmakers":round(o["h"],3),"engine":round(adj,3),"basis":"bookmakers + adjustments"})
    else:
        out.append({**p,"bookmakers":None,"engine":p["chance"],"basis":"estimate, no odds yet"})
json.dump(out,open("nextweek_engine.json","w"),indent=1)
for p in sorted(out,key=lambda p:(p["league"],p["kickoff"])):
    print(f"{p['league']:6} {p['kickoff'][5:16]} {p['home']} v {p['away']}: bookmakers {p['bookmakers'] and round(p['bookmakers']*100)} -> engine {p['engine']*100:.0f}% ({p['basis']})")
