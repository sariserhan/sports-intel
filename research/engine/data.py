"""Finished league matches with prices and features, for a given carry-over share."""
import json,os
from engine import features
from collect import LEAGUES
HERE=os.path.dirname(os.path.abspath(__file__))
def load(carry):
    matches=json.load(open(os.path.join(HERE,"matches.json"))); odds=json.load(open(os.path.join(HERE,"odds.json")))
    stats=json.load(open(os.path.join(HERE,"stats.json"))) if os.path.exists(os.path.join(HERE,"stats.json")) else {}
    out=[]
    for m,f,ctx in features(matches,set(LEAGUES),carry,stats):
        o=odds.get(m["id"])
        if m.get("hs") is None or not o: continue
        out.append({"m":m,"f":f,"ctx":ctx,"odds":o,"y":0 if m["hs"]>m["as"] else 1 if m["hs"]==m["as"] else 2})
    return out
