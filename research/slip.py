"""Choosing a slip from candidate legs. Used by weekly.py.

A slip of n legs is chosen to reach the target price with the highest product of chances: legs
are ranked on log(chance) + λ·log(price), λ rises until the top n reach the target, and no two
legs come from the same game. Legs are treated as independent, which holds roughly for different
games and not for two markets of one game, which is why one game gives one leg at most.

Two slips per page:
  ten   the slip of any size up to MAX_LEGS with the highest chance of every leg winning
  long  the most legs, up to MAX_LEGS, that still reach the target with at least LONG_SHARE of
        the ten slip's chance: many games without giving up much accuracy

What the numbers mean
  chance_all_win   product of the chances: how often a slip like this wins
  expected_return  product of chance × price: what a unit stake returns on average. Below 1 means
                   the margin, paid on every leg, outweighs any edge found."""
import math
from collections import Counter

MAX_LEGS=25; LONG_SHARE=0.8

def _game(l): return l.get("id") or id(l)

def best_of(legs,n,target,cap=None):
    """The n legs reaching the target price with the highest product of chances, or None."""
    def pick(lam):
        ranked=sorted(legs,key=lambda l:-(math.log(l["chance"])+lam*math.log(l["price"])))
        chosen,per,games=[],Counter(),set()
        for l in ranked:
            if _game(l) in games or (cap and per[l["competition"]]>=cap): continue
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

def slips(legs,target=10.0,cap=None,max_legs=MAX_LEGS):
    """{"ten": slip or None, "long": slip or None, "by_size": {n: chance}} for one page."""
    found={n:s for n in range(1,max_legs+1) if (s:=best_of(legs,n,target,cap))}
    if not found: return {"ten":None,"long":None,"by_size":{}}
    ten=max(found.values(),key=chance)
    long_=max((s for s in found.values() if chance(s)>=LONG_SHARE*chance(ten)),key=len)
    return {"ten":summarise(ten),"long":summarise(long_) if len(long_)>len(ten) else None,
            "by_size":{n:round(chance(s),4) for n,s in found.items()}}
