"""Choosing a slip from candidate legs. Used by weekly.py.

A slip of n legs is chosen to reach the target price with the highest product of chances: legs
are ranked on log(chance) + λ·log(price), λ rises until the top n reach the target, and no two
legs come from the same game. Legs are treated as independent, which holds roughly for different
games and not for two markets of one game, which is why one game gives one leg at most.

What a page offers (slips):
  best  since 6 Dec 2026, the recommendation: the single, double and treble (up to BEST_LEGS) with
        the highest expected return, kept only when that return is at least MIN_RETURN
  targets  separate payout options at 1.5x, 2x and 3x total return, not expected-return recommendations
  ten   an option the owner kept: the slip of any size up to MAX_LEGS with the highest chance of
        every leg winning while paying the target (10x)
  long  the most legs, up to MAX_LEGS, that still reach the target with at least LONG_SHARE of
        the ten slip's chance
  sure  the owner's slip (6 Dec 2026): the likeliest winners of the week across every league, one a
        game, at SURE_MIN or more, in slips of the surest SURE_SIZES legs. Built in the morning run,
        as early as the prices exist; nothing waits for kickoff.
The 10x slips have 5 to 15 legs and 6-8% to win, and by the engine's own chances return about
0.66-0.86 per 1 staked, because every leg pays the margin: 46 settled in the first week of
December and none won (3.35 expected). The page shows them as a long shot, with that return.

What the numbers mean
  chance_all_win   product of the chances: how often a slip like this wins
  expected_return  product of chance × price: what a unit stake returns on average. Below 1 means
                   the margin, paid on every leg, outweighs any edge found."""
import datetime as dt
import math
from decimal import Decimal
from zoneinfo import ZoneInfo
from collections import Counter, defaultdict

MAX_LEGS=25; LONG_SHARE=0.8; BEST_LEGS=3; MIN_RETURN=1.0
COMBINED_MIN=0.70
LONG_MIN=0.65
MIN_TARGET_CHANCE=0.25
SURE_MIN=0.70; SURE_SIZES=(3,5,8); SURE_LIST=20

def _game(l): return l.get("id") or id(l)

def best_of(legs,n,target,cap=None,*,distinct_teams=False):
    """The n legs reaching the target price with the highest product of chances, or None."""
    def pick(lam):
        ranked=sorted(legs,key=lambda l:-(math.log(l["chance"])+lam*math.log(l["price"])))
        chosen,per,games,teams=[],Counter(),set(),set()
        for l in ranked:
            if _game(l) in games or (cap and per[l["competition"]]>=cap): continue
            if distinct_teams:
                pair={(l["sport"],l[side].strip().casefold()) for side in ("home","away")}
                if len(pair)!=2 or not teams.isdisjoint(pair): continue
                teams.update(pair)
            chosen.append(l); per[l["competition"]]+=1; games.add(_game(l))
            if len(chosen)==n: return chosen
        return None
    price=lambda s:math.prod(l["price"] for l in s)
    top=pick(1e6)
    if not top or price(top)<target: return None
    first=pick(0.0)
    if price(first)>=target: return first
    lo,hi=0.0,1e6
    for _ in range(60):
        mid=(lo+hi)/2; s=pick(mid)
        lo,hi=(lo,mid) if s and price(s)>=target else (mid,hi)
    return pick(hi)

def chance(s): return math.prod(l["chance"] for l in s)

def summarise(s):
    return {"legs":len(s),"combined_price":round(math.prod(l["price"] for l in s),2),
            "chance_all_win":round(chance(s),4),"expected_return":round(math.prod(l["chance"]*l["price"] for l in s),3),
            "by_competition":dict(Counter(l["competition"] for l in s).most_common()),
            "by_market":dict(Counter(l["market"] for l in s).most_common()),
            "picks":sorted(s,key=lambda l:l["kickoff"])}

def ret(l): return l["chance"]*l["price"]

def best_return(legs,n,cap=None):
    """The n legs, from n different games, with the highest product of chance x price, or None.
    Games nest inside competitions, so taking the best leg of each game and then the best games
    under the cap is exact, not an approximation."""
    per,chosen,games=Counter(),[],set()
    for l in sorted(legs,key=lambda l:-ret(l)):
        if _game(l) in games or (cap and per[l["competition"]]>=cap): continue
        chosen.append(l); per[l["competition"]]+=1; games.add(_game(l))
        if len(chosen)==n: return chosen
    return None

def daily_legs(legs,day,now):
    """The publication's first date in ET, even if the morning build starts before midnight ET."""
    eastern=ZoneInfo("America/New_York")
    start=dt.datetime.combine(dt.date.fromisoformat(day),dt.time.min,tzinfo=eastern)
    end=start+dt.timedelta(days=1)
    eligible=[]
    for leg in legs:
        kickoff=dt.datetime.fromisoformat(leg["kickoff"].replace("Z","+00:00"))
        if kickoff>now and start<=kickoff<end: eligible.append(leg)
    return eligible

def payout_targets(legs,cap,max_legs):
    """Reuse the 10x selector on checked legs. Stop once even the likeliest
    combination of this size cannot improve on the selected slip."""
    legs=[l for l in legs if l["chance"]>=SURE_MIN]
    ranked=sorted((l["chance"] for l in legs),reverse=True)
    targets={}
    for target,upper in ((1.5,2),(2,3),(3,math.inf)):
        pool=[l for l in legs if l["price"]<upper]
        best=None
        ceiling=1.0
        for n,p in enumerate(ranked[:max_legs],1):
            ceiling*=p
            if ceiling<MIN_TARGET_CHANCE or (best and ceiling<=chance(best)): break
            selected=best_of(pool,n,target,cap)
            if not selected or chance(selected)<MIN_TARGET_CHANCE: continue
            # Keep higher payouts in their own tier.
            if math.prod(l["price"] for l in selected)>=upper: continue
            if not best or chance(selected)>chance(best): best=selected
        targets[str(target)]=summarise(best) if best else None
    return targets

def combined_confidence(legs,cap=None,max_legs=MAX_LEGS):
    """Maximise payout subject to the unrounded joint probability floor.
    Finish one competition at a time so only its count and total size matter.
    At equal counts a higher chance AND payout dominates for every future game.
    """
    leagues=defaultdict(lambda:defaultdict(list))
    for leg in legs:
        if leg["chance"]>=COMBINED_MIN:
            leagues[leg["competition"]][_game(leg)].append(leg)

    def frontier(options):
        best_price=0
        for option in sorted(options,key=lambda o:(o[0],o[1]),reverse=True):
            if option[1]>best_price:
                yield option
                best_price=option[1]

    # State values are (joint probability, decimal payout, selected legs).
    states={0:[(1.,1.,())]}
    for games in leagues.values():
        current={(size,0):values for size,values in states.items()}
        for markets in games.values():
            choices=list(frontier((l["chance"],l["price"],l) for l in markets))
            following=defaultdict(list)
            for (size,count),values in current.items():
                following[size,count].extend(values)  # skip this game
                if size>=max_legs or (cap and count>=cap): continue
                for prob,price,picks in values:
                    for p,odds,leg in choices:
                        if prob*p<COMBINED_MIN: break
                        following[size+1,count+1].append((prob*p,price*odds,picks+(leg,)))
            current={k:list(frontier(v)) for k,v in following.items()}
        merged=defaultdict(list)
        for (size,_),values in current.items(): merged[size].extend(values)
        states={size:list(frontier(values)) for size,values in merged.items()}
    best=max((v for size,values in states.items() if size>=2 for v in values),
             key=lambda v:(v[1],v[0],-len(v[2])),default=None)
    return summarise(best[2]) if best else None

def millionaire_picks(legs,cap=None,max_legs=MAX_LEGS):
    """Occasional gross-return scenarios, never a quota. The caller supplies
    upcoming, checked markets. Require positive model value even per leg.
    """
    pool=[l for l in legs if l["chance"]>=LONG_MIN and not l.get("estimated")
          and l.get("market_usable") and not l.get("held_because")
          and Decimal(str(l["price"]))*Decimal(str(l["chance"]))>1]
    # Cheap upper bound even before game, team and competition restrictions.
    prices=sorted((l["price"] for l in pool),reverse=True)[:max_legs]
    if math.prod(prices)<100: return {}
    ceiling=sorted((l["chance"] for l in pool),reverse=True)[:max_legs]
    offers={}
    for stake in (10000,1000,100):
        target=1000000//stake
        best=None
        upper=bound=1.
        for n,(price,p) in enumerate(zip(prices,ceiling),1):
            upper*=price; bound*=p
            if best and bound<=chance(best): break
            if n<2 or upper<target: continue
            selected=best_of(pool,n,target,cap,distinct_teams=True)
            if not selected: continue
            payout=math.prod(Decimal(str(l["price"])) for l in selected)
            if not target<=payout<target*10: continue
            if not best or chance(selected)>chance(best): best=selected
        if best:
            offers[str(stake)]=summarise(best)|{"chance_all_win":chance(best),
                "combined_price":float(math.prod(Decimal(str(l["price"])) for l in best))}
    return offers

def recommended_slips(legs,cap=None,target=10.0):
    """Only the optional long shots can draw from the wider pool."""
    regular=[l for l in legs if l["chance"]>=SURE_MIN]
    long_pool=[l for l in legs if l["chance"]>=LONG_MIN]
    return slips(regular,cap,target,long_pool=long_pool)|{"combined":combined_confidence(regular,cap)}

def slips(legs,cap=None,target=10.0,best_legs=BEST_LEGS,max_legs=MAX_LEGS,min_return=MIN_RETURN,*,long_pool=None):
    """One page's slips:
      best      slips of 1 to best_legs legs returning at least min_return
      by_size   {n: {chance, expected_return}} for the best slip of each size, offered or not, so the
                page can say how far short the best one fell
      ten, long the 10x option (or None), and ten_sizes {n: chance} of the best target slip per size"""
    found={n:s for n in range(1,best_legs+1) if (s:=best_return(legs,n,cap))}
    by_size={n:{"chance":round(chance(s),4),"expected_return":round(math.prod(ret(l) for l in s),3)} for n,s in found.items()}
    out={"best":[summarise(s) for n,s in found.items() if math.prod(ret(l) for l in s)>=min_return],"by_size":by_size,"min_return":min_return}
    out["targets"]=payout_targets(legs,cap,max_legs)
    if long_pool is None: long_pool=legs
    tens={n:s for n in range(1,max_legs+1) if (s:=best_of(long_pool,n,target,cap))}
    if not tens: return out|{"ten":None,"long":None,"ten_sizes":{}}
    ten=max(tens.values(),key=chance)
    long_=max((s for s in tens.values() if chance(s)>=LONG_SHARE*chance(ten)),key=len)
    return out|{"ten":summarise(ten),"long":summarise(long_) if len(long_)>len(ten) else None,
                "ten_sizes":{n:round(chance(s),4) for n,s in tens.items()}}

def sure(legs,cap=None,min_chance=SURE_MIN,sizes=SURE_SIZES,top=SURE_LIST):
    """The surest winners: winner legs (never the draw) at min_chance or more, the likeliest side of
    each game, most likely first, at most cap a competition. {"legs": the top `top`, "slips":
    {n: the surest n together}} with each slip's chance that every leg wins."""
    best={}
    for l in legs:
        if l["market"]!="winner" or l.get("side")=="draw" or l["chance"]<min_chance: continue
        if _game(l) not in best or l["chance"]>best[_game(l)]["chance"]: best[_game(l)]=l
    ranked,per=[],Counter()
    for l in sorted(best.values(),key=lambda l:(-l["chance"],l["kickoff"])):
        if cap and per[l["competition"]]>=cap: continue
        ranked.append(l); per[l["competition"]]+=1
    return {"min_chance":min_chance,"legs":ranked[:top],"slips":{n:summarise(ranked[:n]) for n in sizes if len(ranked)>=n}}
