"""Why the picks lost, and what the engine should change: the loss review on the Track record.

usage: losses.py [--no-fetch] [--out FILE]   (default out/losses.json)

Every archived pick that lost gets one verdict, from the closing price and the score:

  market knew more   DraftKings' closing price rated our side at least 7 points below what we
                     gave it when picked. Something came out before kickoff that we did not have
                     (an absence, a line-up, weather): the engine's miss, not luck.
  close call         the market still agreed at kickoff and it lost narrowly: by a goal or a draw
                     in football, 6 points in basketball, a goal in hockey, 7 in American football,
                     or a total within that much of its line. A pick at 75% loses 1 time in 4.
  beaten clearly     the market agreed and it lost by more. One is noise; many in one place are
                     a pattern.

Then, per sport, market, competition and chance group, whether the picks lost more often than
their chances said, beyond what luck covers (two standard errors), and whether the market moved
against them more often than against the winners.

Rules. A group that loses more than luck explains over at least review.ENOUGH (100) settled
picks becomes a proposed rule: hold that sport's market, that competition, or picks under a chance.
Nothing changes until the owner approves it in rules.json (Claude edits that file when asked);
weekly.py then holds the legs an approved rule covers, naming the rule. Rejected rules stay
recorded so they are not proposed again. The monthly refit separately recalibrates every chance
from all settled results, which is the engine improving itself without anyone's say.
"""
import json,os,sys,math,datetime as dt
from collections import defaultdict
HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
import clv
from markets import settle
from review import ENOUGH,BANDS

RULES=os.path.join(HERE,"rules.json")
OUT=os.path.join(HERE,"out","losses.json")
# Lost by this much or less is a close call (goals or points).
NARROW={"soccer":1,"basketball":6,"hockey":1,"football":7,"baseball":1}
# The closing chance this far below ours means the market learned something before kickoff.
DRIFT=0.07
# A group is shown as one to watch from this many settled picks.
WATCH=20

def short(l,hs,as_):
    """How far a lost leg was from winning, in goals or points; None for a market with no margin."""
    ours,theirs=(hs,as_) if l["side"]=="home" else (as_,hs)
    m=l["market"]
    if m in ("winner","double_chance"): return theirs-ours
    if m=="handicap": return theirs-(ours+l["line"])
    if m=="total": return (l["line"]-(hs+as_)) if l["side"]=="over" else (hs+as_-l["line"])
    return None

def band(c): return next((f"{lo:.0%}-{min(hi,1):.0%}" for lo,hi in BANDS if lo<=c<hi),"under 60%")

def verdict(l,c,r):
    """One lost leg: market knew more, close call or beaten clearly, with the reason in words."""
    picked=l.get("priced_chance") or l["chance"]
    cc=r.get("close_chance")
    gap=short(l,c["hs"],c["as"])
    narrow=gap is not None and gap<=NARROW.get(l["sport"],1)
    if cc is not None and cc<=picked-DRIFT:
        return "market knew more",f"Picked at {picked:.0%}; by kickoff the market gave it {cc:.0%}. News we did not have moved the price."
    if r.get("why")=="line moved" and r.get("line_better") is False:
        return "market knew more","The line moved against it before kickoff: the market saw something we did not."
    at=f"the market still gave it {cc:.0%} at kickoff" if cc is not None else "no closing price to compare"
    res=result_words(l,c["hs"],c["as"])
    if narrow: return "close call",f"{res}, narrowly; {at}. A {l['chance']:.0%} pick loses {1-l['chance']:.0%} of the time."
    return "beaten clearly",f"{res}; {at}. One is noise; a run of them in one place is a pattern."

def result_words(l,hs,as_):
    """The result from the pick's side: 'Lost 1-2' for a team, 'Ended with 5 goals' for a total."""
    if l["market"]=="total":
        unit="goals" if l["sport"] in ("soccer","hockey") else "points" if l["sport"] in ("basketball","football") else "runs"
        return f"Ended with {hs+as_} {unit} against a line of {l['line']:g}"
    ours,theirs=(hs,as_) if l["side"]=="home" else (as_,hs)
    return f"{'Drew' if ours==theirs else 'Lost'} {ours}-{theirs}"

def group(rows):
    """Settled picks in a group: lost against the losses their chances said, and luck's range."""
    s=[r for r in rows if r["won"] is not None]
    if not s: return {"settled":0}
    exp=sum(1-r["chance"] for r in s); lost=sum(1-r["won"] for r in s)
    luck=2*math.sqrt(sum(r["chance"]*(1-r["chance"]) for r in s))
    drift=[r for r in s if r.get("close_chance") is not None]
    against=lambda xs:(sum((r["close_chance"]<=(r.get("priced_chance") or r["chance"])-DRIFT) for r in xs)/len(xs)) if xs else None
    over=lost-exp
    say=("too early" if len(s)<ENOUGH else "losing more than its chances" if over>luck else "losing less than its chances" if over<-luck else "as its chances said")
    return {"settled":len(s),"lost":lost,"expected":round(exp,2),"luck":round(luck,2),"over":round(over,2),"verdict":say,
            "moved_against_losers":against([r for r in drift if not r["won"]]),"moved_against_winners":against([r for r in drift if r["won"]])}

def proposals(groups,decided):
    """Rules from groups that lose more than luck explains. Below ENOUGH they wait, with their evidence."""
    out=[]
    for kind,label in (("market","Hold {v} picks"),("competition","Hold picks in {v}"),("sport","Hold {v} picks"),("band","Hold picks ScoreVane gives {v}")):
        for v,g in groups[kind].items():
            if not g["settled"] or g["over"]<=0: continue
            rid=f"hold-{kind}-{v}"
            passed=g["verdict"]=="losing more than its chances"
            state=decided.get(rid,{}).get("decision") or ("awaiting your approval" if passed else "watching")
            # Worth watching only with some size and a lag of at least half what luck covers.
            if state=="watching" and (g["settled"]<WATCH or g["over"]<g["luck"]/2): continue
            out.append({"id":rid,"kind":kind,"value":v,"rule":label.format(v=v),"state":state,
                        "evidence":f"{g['lost']} lost of {g['settled']} where {g['expected']:.1f} were expected; luck covers ±{g['luck']:.1f}"
                                   + ("" if g["settled"]>=ENOUGH else f"; needs {ENOUGH} settled to decide"),
                        "on":decided.get(rid,{}).get("on")})
    order={"awaiting your approval":0,"watching":1,"approved":2,"rejected":3}
    return sorted(out,key=lambda p:(order.get(p["state"],9),p["id"]))

def decisions():
    return json.load(open(RULES)).get("rules",{}) if os.path.exists(RULES) else {}

def build(legs,close,today=None):
    rows=[]; lost=[]; comparisons=[]; moved=0
    for l in legs:
        c=close.get(l["id"])
        if not c: continue
        won=settle(l,c["hs"],c["as"],c["finish"],l["sport"])
        r=clv.score(l,c) if c.get("o") else {"why":"no closing price"}
        if r.get("close_price") is not None:
            comparisons.append({"pick":l["pick"],"kickoff":l["kickoff"],"home":l["home"],"away":l["away"],
                                "published":l["price"],"closing":r["close_price"],"clv":r["clv"]})
        elif r.get("why")=="line moved": moved+=1
        row={**l,"won":won,"close_chance":r.get("close_chance"),"score":[c["hs"],c["as"]]}
        rows.append(row)
        if won==0:
            v,why=verdict(l,c,r)
            lost.append({k:l.get(k) for k in ("pick","home","away","sport","competition","kickoff","market","price","chance")}|{"verdict":v,"why":why,"score":[c["hs"],c["as"]],"close_chance":r.get("close_chance")})
    by=lambda f:{k:group([r for r in rows if f(r)==k]) for k in sorted({f(r) for r in rows})}
    groups={"sport":by(lambda r:r["sport"]),"market":by(lambda r:f"{r['sport']} {r['market']}"),"competition":by(lambda r:r["competition"]),"band":by(lambda r:band(r["chance"]))}
    counts=defaultdict(int)
    for x in lost: counts[x["verdict"]]+=1
    return {"built":dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),"enough":ENOUGH,
            "closing":{"matched":len(comparisons),"moved":moved,"finished":len(rows),
                       "better":sum(r["published"]>r["closing"] for r in comparisons),
                       "mean":sum(r["clv"] for r in comparisons)/len(comparisons) if comparisons else None,
                       "recent":sorted(comparisons,key=lambda r:r["kickoff"],reverse=True)[:20]},
            "all":group(rows),"verdicts":dict(counts),"lost":sorted(lost,key=lambda x:x["kickoff"],reverse=True)[:80],
            "groups":groups,"proposals":proposals(groups,decisions())}

def main():
    dest=sys.argv[sys.argv.index("--out")+1] if "--out" in sys.argv else OUT
    legs=clv.archived()
    close=clv.fetch(legs,"--no-fetch" not in sys.argv)
    out=build(legs,close)
    os.makedirs(os.path.dirname(os.path.abspath(dest)),exist_ok=True); json.dump(out,open(dest,"w"))
    print(f"{out['all'].get('settled',0)} settled, {len(out['lost'])} lost reviewed, {len(out['proposals'])} rules proposed or watched; written to {dest}")

if __name__=="__main__": main()
