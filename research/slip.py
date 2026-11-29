"""Weekly mixed-sports slip: up to --max-legs winner picks whose combined price reaches --target,
chosen so the chance of every leg winning is as high as it can be.

usage: slip.py FROM TO [--target 10] [--max-legs 30] [--legs N] [--min-chance 0.55]
                       [--max-per-competition K] [--sports soccer,basketball,hockey,football,baseball]

Candidates are the picks that passed every hold-back in engine/picks.py (football: all leagues,
UEFA, cups, Nations League) and multi/us_picks.py (NBA, NHL, NFL, MLB, WNBA, college). One leg
per game. Legs are treated as independent, which holds roughly for different games.

The choice: among slips of N legs whose prices multiply to at least the target, keep the one with
the highest product of chances, and over N = 1..max-legs the best of those (or N fixed by --legs).
For a fixed N this is found by ranking legs on log(chance) + λ·log(price) and raising λ until the
top N reach the target.

What the numbers mean
  chance_all_win   product of the chances: how often a slip like this wins
  expected_return  product of chance × price: what a unit stake returns on average. Below 1 means
                   the bookmakers' margin, multiplied over every leg, outweighs any edge found.
Neither is a promise; both are only as good as the chances, which the walk-forward tests show are
close to the bookmakers' own."""
import json,math,os,sys
from collections import Counter
ROOT=os.path.dirname(os.path.abspath(__file__))
sys.path[:0]=[os.path.join(ROOT,"engine"),os.path.join(ROOT,"multi")]

def arg(name,default,cast=str):
    return cast(sys.argv[sys.argv.index(name)+1]) if name in sys.argv else default

def candidates(start,end,sports,min_chance):
    out=[]
    if "soccer" in sports:
        import picks as football
        out+=football.build(start,end,min_chance)["picks"]
    if sports-{"soccer"}:
        import us_picks
        out+=[l for l in us_picks.build(start,end,min_chance)["picks"] if l["sport"] in sports]
    return [l for l in out if l["chance"]>=min_chance and l["price"]>1]

def best_of(legs,n,target,cap):
    """The n legs reaching the target price with the highest product of chances, or None."""
    def pick(lam):
        ranked=sorted(legs,key=lambda l:-(math.log(l["chance"])+lam*math.log(l["price"])))
        chosen,per=[],Counter()
        for l in ranked:
            if cap and per[l["competition"]]>=cap: continue
            chosen.append(l); per[l["competition"]]+=1
            if len(chosen)==n: return chosen
        return None
    price=lambda s:math.prod(l["price"] for l in s)
    top=pick(1e6)                              # the n longest prices allowed: the most it can pay
    if not top or price(top)<target: return None
    lo,hi=0.0,1e6
    if price(pick(0.0))>=target: return pick(0.0)
    for _ in range(60):
        mid=(lo+hi)/2; s=pick(mid)
        lo,hi=(lo,mid) if s and price(s)>=target else (mid,hi)
    return pick(hi)

def summarise(s):
    return {"legs":len(s),"combined_price":round(math.prod(l["price"] for l in s),2),
            "chance_all_win":round(math.prod(l["chance"] for l in s),4),
            "expected_return":round(math.prod(l["chance"]*l["price"] for l in s),3),
            "by_competition":dict(Counter(l["competition"] for l in s).most_common()),
            "picks":sorted(s,key=lambda l:l["kickoff"])}

def main():
    start,end=sys.argv[1],sys.argv[2]
    target=arg("--target",10.0,float); max_legs=arg("--max-legs",30,int); fixed=arg("--legs",None,int)
    min_chance=arg("--min-chance",0.55,float); cap=arg("--max-per-competition",None,int)
    sports=set(arg("--sports","soccer,basketball,hockey,football,baseball").split(","))
    legs=candidates(start,end,sports,min_chance)
    sizes=[fixed] if fixed else range(1,max_legs+1)
    slips=[(n,best_of(legs,n,target,cap)) for n in sizes]
    slips=[(n,s) for n,s in slips if s]
    if not slips:
        json.dump({"window":[start,end],"target":target,"candidates":len(legs),"slip":None,
                   "why":"no slip of the allowed size reaches the target with the legs available"},sys.stdout,indent=1); return
    best=max(slips,key=lambda x:math.prod(l["chance"] for l in x[1]))[1]
    by_size={n:{"chance_all_win":round(math.prod(l["chance"] for l in s),4),"expected_return":round(math.prod(l["chance"]*l["price"] for l in s),3)} for n,s in slips}
    json.dump({"window":[start,end],"target":target,"min_chance":min_chance,"candidates":len(legs),
               "slip":summarise(best),"by_size":by_size},sys.stdout,indent=1,ensure_ascii=False)

if __name__=="__main__": main()
