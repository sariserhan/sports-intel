"""Chances for upcoming league matches from the refitted weights.

usage: predict.py FROM TO [--top5-v-bottom5]   (dates as YYYY-MM-DD, kickoff window, UTC)
Needs collect.py's matches.json for the tables. Fetches current prices for the window only."""
import json,sys,os,concurrent.futures as cf
from data import HERE
from engine import features,fair
from model import predict
from collect import LEAGUES,odds as fetch_odds
os.chdir(HERE)
start,end=sys.argv[1],sys.argv[2]; only=("--top5-v-bottom5" in sys.argv)
W=json.load(open("weights.json"))
matches=json.load(open("matches.json")); stats=json.load(open("stats.json")) if os.path.exists("stats.json") else {}
due=[(m,f,c) for m,f,c in features(matches,set(LEAGUES),W["carry"],stats) if m.get("hs") is None and start<=m["date"][:10]<=end]
if only: due=[d for d in due if d[1]["top5_v_bottom5"]]
with cf.ThreadPoolExecutor(8) as ex: prices=list(ex.map(lambda d:fetch_odds(d[0]),due))
out=[]
for (m,f,c),o in zip(due,prices):
    if not o: out.append({"league":m["league"],"kickoff":m["date"],"home":m["home"],"away":m["away"],"rank":c["rank"],"odds":None}); continue
    p=predict(W["theta"],[{"odds":o,"f":f}],W["features"])[0]; q=fair(o)
    out.append({"league":m["league"],"kickoff":m["date"],"home":m["home"],"away":m["away"],"rank":c["rank"],"odds":o,
                "bookmakers":[round(x,3) for x in q],"engine":[round(float(x),3) for x in p],
                "home_or_draw":round(float(p[0]+p[1]),3),"draw_or_away":round(float(p[1]+p[2]),3)})
json.dump(out,sys.stdout,indent=1)
