"""How often legs of each sport, market and size of chance actually won, from every finished game
with closing prices in both collectors. Writes calibration.json, which weekly.py reads.

usage: calibrate.py

Football uses the collected leagues (cups are not priced after the fact); the American sports
use every league in multi/us_games.py. Closing prices are the ones ESPN keeps, so this measures
the price a leg had at kickoff, a little sharper than the one at pick time."""
import json,os,sys
ROOT=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,ROOT)
from markets import BUCKETS,Calibration,cal_market,legs,settle

def history():
    """(sport, prices, home score, away score, finish) for every finished, priced game."""
    out=[]
    m=json.load(open(os.path.join(ROOT,"engine","matches.json"))); o=json.load(open(os.path.join(ROOT,"engine","odds.json")))
    out+=[("soccer",o[x["id"]],x["hs"],x["as"],x.get("finish")) for x in m if x.get("hs") is not None and o.get(x["id"])]
    g=json.load(open(os.path.join(ROOT,"multi","games.json"))); u=json.load(open(os.path.join(ROOT,"multi","odds.json")))
    out+=[(x["sport"],u[x["id"]],x["hs"],x["as"],x.get("finish")) for x in g if x.get("hs") is not None and u.get(x["id"])]
    return out

def build():
    cal=Calibration()
    for sport,o,hs,as_,finish in history():
        for leg in legs(sport,o,"home","away"):
            cal.add(sport,cal_market(leg),leg["chance"],settle(leg,hs,as_,finish,sport))
    return cal

def load():
    """The saved calibration as a Calibration, or an empty one (every market untested)."""
    cal=Calibration(); path=os.path.join(ROOT,"calibration.json")
    if not os.path.exists(path): return cal
    for key,v in json.load(open(path)).items():
        sport,market=key.split("/")
        for b in v["buckets"]:
            k=max(j for j,x in enumerate(BUCKETS[:-1]) if b["from"]>=x-1e-9)
            cal.cells[(sport,market,k)]=[b["n"],b["priced"]*b["n"],round(b["won"]*b["n"])]
    return cal

if __name__=="__main__":
    cal=build(); d=cal.dump()
    json.dump(d,open(os.path.join(ROOT,"calibration.json"),"w"),indent=1)
    for k,v in d.items():
        x=v["verdict"]
        print(f"{k:28} {'usable' if x['usable'] else 'NOT usable':10} n={x['n']:6}"+(f"  priced {x['priced']:.1%} won {x['won']:.1%} gap {x['gap']:+.1%}" if "gap" in x else f"  {x['why']}"))
