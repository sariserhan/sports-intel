"""Monthly refit of the home-win adjustments on top of the bookmakers' price.

Holds out last calendar month, fits on everything before it, and keeps the new adjustments
only if they beat the bookmakers' own price on that unseen month. Otherwise the engine falls
back to the bookmakers as they are (no adjustments) until a later refit earns them back.
The kept adjustments are then refitted on every match, held-out month included.
Run collect.py first."""
import json,math,os,datetime as dt
from engine import features,sig
from collect import LEAGUES
os.chdir(os.path.dirname(os.path.abspath(__file__)))
USE=["top5_v_bottom5","home_lost3","form"]
logit=lambda p:math.log(p/(1-p))

def rows():
    matches=json.load(open("matches.json")); odds=json.load(open("odds.json")); out=[]
    for m,x in features(matches,set(LEAGUES)):
        o=odds.get(m["id"])
        if m.get("hs") is None or not o or not 0<o["h"]<1: continue
        rh,ra,n=x["_rank"]
        f={"top5_v_bottom5":1.0 if rh<=5 and ra>n-5 else 0.0,"home_lost3":1.0 if x["streak"]<=-3 else 0.0,"form":x["form"]/3}
        out.append((m,f,1 if m["hs"]>m["as"] else 0,o["h"]))
    return out
def pred(w,r): return sig(w["a"]+w["b"]*logit(r[3])+sum(w[k]*r[1][k] for k in USE))
def fit(data,l2=2.0):
    w={"a":0.0,"b":1.0,**{k:0.0 for k in USE}}
    for _ in range(3000):
        g={k:0.0 for k in w}
        for r in data:
            e=r[2]-pred(w,r); g["a"]+=e; g["b"]+=e*logit(r[3])
            for k in USE: g[k]+=e*r[1][k]
        for k in w: w[k]+=0.5*(g[k]-(l2*w[k] if k in USE else 0))/len(data)
    return w
def loss(fn,d): return -sum(math.log(fn(r) if r[2] else 1-fn(r)) for r in d)/len(d)

if __name__=="__main__":
    today=dt.date.today(); first=today.replace(day=1); held=(first-dt.timedelta(days=1)).replace(day=1)
    data=rows(); train=[r for r in data if r[0]["date"]<held.isoformat()]; test=[r for r in data if held.isoformat()<=r[0]["date"]<first.isoformat()]
    if len(train)<300 or len(test)<100:
        print(f"Too few matches to refit: {len(train)} before {held:%b %Y}, {len(test)} in it. Weights left as they were.")
        raise SystemExit(0)
    w=fit(train); book=loss(lambda r:r[3],test); eng=loss(lambda r:pred(w,r),test)
    kept=eng<book
    final=fit(data) if kept else {"a":0.0,"b":1.0,**{k:0.0 for k in USE}}
    json.dump({"use":USE,"w":final,"refitted":today.isoformat(),"held_out":f"{held:%Y-%m}","kept":kept},open("adjust_weights.json","w"),indent=1)
    p=lambda b,t5=0:sig(final["a"]+final["b"]*logit(b)+final["top5_v_bottom5"]*t5)
    line=(f"| {today} | {held:%b %Y} | {len(train)} | {len(test)} | {book:.4f} | {eng:.4f} | {'kept' if kept else 'dropped: bookmakers only'} "
          f"| {p(.65):.0%} / {p(.65,1):.0%} | {final['top5_v_bottom5']:+.2f} | {final['home_lost3']:+.2f} | {final['form']:+.2f} |")
    log="REFITS.md"
    if not os.path.exists(log):
        open(log,"w").write("# Monthly refits\n\nLog-loss on the held-out month, home win only, lower is better. "
          "Bookmakers' 65% becomes: plain / top five v bottom five.\n\n"
          "| Refitted | Held out | Fit on | Tested on | Bookmakers | Engine | Outcome | 65% becomes | Top 5 v bottom 5 | Lost 3 | Form |\n"
          "|---|---|---|---|---|---|---|---|---|---|---|\n")
    open(log,"a").write(line+"\n"); print(line)
    if os.environ.get("GITHUB_STEP_SUMMARY"): open(os.environ["GITHUB_STEP_SUMMARY"],"a").write(open(log).read())
