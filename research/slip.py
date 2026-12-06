"""Choosing a slip from candidate legs. Used by weekly.py.

A slip of n legs is chosen to reach the target price with the highest product of chances: legs
are ranked on log(chance) + λ·log(price), λ rises until the top n reach the target, and no two
legs come from the same game. Legs are treated as independent, which holds roughly for different
games and not for two markets of one game, which is why one game gives one leg at most.

What a page offers (slips, since 6 Dec 2026): the single, double and treble with the highest
expected return, kept only when that return is at least MIN_RETURN. Until then the pages built a
10x slip and a longer one by the highest chance of reaching 10x: 5 to 15 legs, 6-8% to win, and by
the engine's own chances each returned 0.66-0.86 per 1 staked, because every leg pays the margin.
Fourteen of them settled in the first week and none won, as expected. best_of stays for
Evaluate's comparison and the tests.

What the numbers mean
  chance_all_win   product of the chances: how often a slip like this wins
  expected_return  product of chance × price: what a unit stake returns on average. Below 1 means
                   the margin, paid on every leg, outweighs any edge found."""
import math
from collections import Counter

MAX_LEGS=3; MIN_RETURN=1.0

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

def slips(legs,cap=None,max_legs=MAX_LEGS,min_return=MIN_RETURN):
    """{"best": slips of 1 to max_legs legs returning at least min_return, "by_size": {n: {chance,
    expected_return}}} for one page. by_size keeps the sizes below min_return too, so the page can
    say how far short the best one fell."""
    found={n:s for n in range(1,max_legs+1) if (s:=best_return(legs,n,cap))}
    by_size={n:{"chance":round(chance(s),4),"expected_return":round(math.prod(ret(l) for l in s),3)} for n,s in found.items()}
    return {"best":[summarise(s) for n,s in found.items() if by_size[n]["expected_return"]>=min_return],"by_size":by_size,"min_return":min_return}
