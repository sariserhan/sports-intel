"""Every priced market of a game as legs, how each leg settles, and the calibration that turns a
bookmaker's chance into the rate at which such legs actually won.

Markets (all priced by DraftKings through ESPN, no other source):
  winner         football 1X2 home, draw or away, money line elsewhere (includes overtime)
  double_chance  football handicap of 0.5: home or draw, draw or away
  handicap       any other spread: point spread, puck line, run line, football handicap
  total          over or under the goals, points or runs line

A leg's chance is the bookmakers' price without the margin: the power method over the three
1X2 prices or over the two prices of a pair. The calibration then moves it toward what history
shows for legs of that sport, market and size of chance (see `Calibration`).

ESPN carries one handicap and one total line per game, so some football bets have no price.
`estimated` adds them from the game's own prices, marked "est": the double chance the handicap
does not give (1X2 chances summed), both teams to score, and over or under 2.5 goals when the
bookmaker's line is another (both from independent Poisson goals fitted to the 1X2 and total
prices). Their price is the fair price with the game's total margin added, so it is only near
what a bookmaker offers. They are calibrated under their own key (`cal_market`), so history
tests the estimate itself, and they never go on the engine's slips."""
import math
from collections import defaultdict

def fair_pair(a,b):
    """Margin-free chances of a two-way pair of decimal prices, by the power method."""
    r=[1/a,1/b]
    if sum(r)<=1: t=sum(r); return r[0]/t,r[1]/t
    lo,hi=1.0,4.0
    for _ in range(60):
        k=(lo+hi)/2
        lo,hi=(k,hi) if sum(x**k for x in r)>1 else (lo,k)
    k=(lo+hi)/2; q=[x**k for x in r]; t=sum(q); return q[0]/t,q[1]/t

def fair_three(o):
    r=[1/o["H"],1/o["D"],1/o["A"]]
    if sum(r)<=1: t=sum(r); return [x/t for x in r]
    lo,hi=1.0,4.0
    for _ in range(60):
        k=(lo+hi)/2
        lo,hi=(k,hi) if sum(x**k for x in r)>1 else (lo,k)
    q=[x**((lo+hi)/2) for x in r]; t=sum(q); return [x/t for x in q]

def _poisson_cdf(k,mu):
    """P(N <= k) for N ~ Poisson(mu)."""
    term=total=math.exp(-mu)
    for i in range(1,int(math.floor(k))+1): term*=mu/i; total+=term
    return total

def _over_share(mu,line):
    """Of the results that settle a total at this line, the share that go over (a push is void)."""
    under=_poisson_cdf(math.ceil(line)-1,mu); over=1-_poisson_cdf(math.floor(line),mu)
    return over/(over+under)

def _home_share(lh,la):
    """P(home win) / P(home or away win) for independent Poisson goals."""
    ph=pa=0.0
    fh=[math.exp(-lh)*lh**i/math.factorial(i) for i in range(16)]; fa=[math.exp(-la)*la**i/math.factorial(i) for i in range(16)]
    for i in range(16):
        for j in range(16):
            if i>j: ph+=fh[i]*fa[j]
            elif j>i: pa+=fh[i]*fa[j]
    return ph/(ph+pa)

def goals(ph,pa,line,over):
    """Expected goals (home, away) matching the margin-free chances: the total sets their sum, the
    1X2 the split. Draws are left out of the split because independent Poisson under-rates them."""
    lo,hi=0.05,10.0
    for _ in range(60):
        mu=(lo+hi)/2; lo,hi=(mu,hi) if _over_share(mu,line)<over else (lo,mu)
    mu=(lo+hi)/2; want=ph/(ph+pa); lo,hi=0.001,0.999
    for _ in range(50):
        s=(lo+hi)/2; lo,hi=(s,hi) if _home_share(s*mu,(1-s)*mu)<want else (lo,s)
    s=(lo+hi)/2
    return s*mu,(1-s)*mu

def cal_market(leg):
    """The calibration key of a leg: its market, with "_est" when its price is the engine's estimate."""
    return leg["market"]+("_est" if leg.get("est") else "")

def estimated(o,home,away,have):
    """The football bets ESPN does not price, from the 1X2 and the total (see the module notes).
    `have` holds the (market, side, line) legs that already have a real price."""
    if not (o.get("H") and o.get("D") and o.get("A")): return []
    t,ov,un=_num(o.get("line")),o.get("over"),o.get("under")
    if t is None or not ov or not un or min(ov,un)<=1: return []
    ph,pd,pa=fair_three(o); qo,_=fair_pair(ov,un)
    margin=1/ov+1/un
    price=lambda c:round(1/(c*margin),2)
    leg=lambda m,s,l,label,c:{"market":m,"side":s,"line":l,"label":label,"price":price(c),"chance":c,"est":True}
    out=[]
    if ("double_chance","home",0.5) not in have: out.append(leg("double_chance","home",0.5,f"{home} or draw",ph+pd))
    if ("double_chance","away",0.5) not in have: out.append(leg("double_chance","away",0.5,f"{away} or draw",pa+pd))
    lh,la=goals(ph,pa,t,qo)
    yes=(1-math.exp(-lh))*(1-math.exp(-la))
    out+=[leg("btts","yes",None,"Both teams to score",yes),leg("btts","no",None,"Not both teams to score",1-yes)]
    if t!=2.5:
        over=1-_poisson_cdf(2,lh+la)
        out+=[leg("total","over",2.5,"Over 2.5 goals",over),leg("total","under",2.5,"Under 2.5 goals",1-over)]
    return out

UNIT={"soccer":"goals","basketball":"points","hockey":"goals","football":"points","baseball":"runs"}
def _num(x):
    try: return float(x)
    except (TypeError,ValueError): return None
def _line(x): return f"{x:+g}"

def legs(sport,o,home,away,winner=None):
    """Every leg of one game from its prices. `winner` overrides the winner chances (home, away),
    for the football engine. Each leg: market, side (home, away, over, under), line, label,
    price, chance."""
    if not o: return []
    out=[]
    pd=None
    if sport=="soccer" and o.get("D"):
        ph,pd,pa=fair_three(o)
        if winner: ph,pa=winner; pd=max(1-ph-pa,0.01)
    else:
        ph,pa=fair_pair(o["H"],o["A"])
        if winner: ph,pa=winner
    out+=[{"market":"winner","side":"home","line":None,"label":f"{home} to win","price":o["H"],"chance":ph},
          {"market":"winner","side":"away","line":None,"label":f"{away} to win","price":o["A"],"chance":pa}]
    if pd is not None: out.insert(1,{"market":"winner","side":"draw","line":None,"label":"Draw","price":o["D"],"chance":pd})
    h,ph_,pa_=_num(o.get("hcap")),o.get("hcap_home"),o.get("hcap_away")
    if h is not None and ph_ and pa_ and min(ph_,pa_)>1:
        qh,qa=fair_pair(ph_,pa_)
        if sport=="soccer" and abs(h)==0.5:
            # +0.5 for home is home or draw; the away side of that pair is the plain away win, kept above.
            if h>0: out.append({"market":"double_chance","side":"home","line":h,"label":f"{home} or draw","price":ph_,"chance":qh})
            else: out.append({"market":"double_chance","side":"away","line":-h,"label":f"{away} or draw","price":pa_,"chance":qa})
        elif h!=0:
            out+=[{"market":"handicap","side":"home","line":h,"label":f"{home} {_line(h)}","price":ph_,"chance":qh},
                  {"market":"handicap","side":"away","line":-h,"label":f"{away} {_line(-h)}","price":pa_,"chance":qa}]
    t,ov,un=_num(o.get("line")),o.get("over"),o.get("under")
    if t is not None and ov and un and min(ov,un)>1:
        qo,qu=fair_pair(ov,un); unit=UNIT.get(sport,"")
        out+=[{"market":"total","side":"over","line":t,"label":f"Over {t:g} {unit}","price":ov,"chance":qo},
              {"market":"total","side":"under","line":t,"label":f"Under {t:g} {unit}","price":un,"chance":qu}]
    if sport=="soccer": out+=estimated(o,home,away,{(l["market"],l["side"],l["line"]) for l in out})
    return out

def settle(leg,hs,as_,finish=None,sport=None):
    """1 won, 0 lost, None void (a push, or a football total after extra time, whose 90-minute
    score is not known). Football winner and double chance settle on 90 minutes: a finish of AET or
    FT-Pens means level after 90."""
    level90=finish in ("AET","FT-Pens")
    m,side=leg["market"],leg["side"]
    if m=="winner":
        if side=="draw": return 1 if level90 or hs==as_ else 0
        if level90: return 0
        if hs==as_: return None if sport=="football" else 0   # an NFL tie is a push; a football draw loses
        return 1 if (hs>as_)==(side=="home") else 0
    if m=="double_chance":
        if level90 or hs==as_: return 1
        return 1 if (hs>as_)==(side=="home") else 0
    if m=="handicap":
        mine,theirs=(hs,as_) if side=="home" else (as_,hs)
        d=mine+leg["line"]-theirs
        return None if d==0 else 1 if d>0 else 0
    if m=="btts":
        if level90: return None   # the 90-minute score is not known
        return 1 if (hs>0 and as_>0)==(side=="yes") else 0
    if m=="total":
        if level90: return None
        d=hs+as_-leg["line"]
        return None if d==0 else 1 if (d>0)==(side=="over") else 0
    raise ValueError(m)

BUCKETS=[0.5,0.55,0.6,0.65,0.7,0.75,0.8,0.85,0.9,0.95,1.0001]
PRIOR=200          # games' worth of trust in the price before history moves it
MIN_TESTED=300     # legs at 50% or more a market needs before it may go on a slip
MIN_GROUP=30       # legs a chance group needs before its own gap can refuse a leg

class Calibration:
    """For each sport and market, legs from finished games grouped by chance: how many, the mean
    chance the price gave, and the share that won.

    A market may be used once it has MIN_TESTED settled legs at 50% or more. A new leg's chance is
    lowered by the market's whole gap (won minus priced, over every leg at 50% or more), weighted
    n/(n+PRIOR), when that gap is negative, and never raised: a single chance group's gap is mostly
    noise (ten groups per market, a few hundred legs each), and a slip chosen for the highest
    chance would pick out exactly the groups that look under-priced by luck. A leg is refused when
    its own group won significantly less often than priced (more than two standard errors short,
    with at least MIN_GROUP legs): there the price is least trustworthy."""
    def __init__(self):
        self.cells=defaultdict(lambda:[0,0.0,0])     # (sport, market, bucket) -> n, sum chance, wins
    def add(self,sport,market,chance,won):
        if chance<0.5 or won is None: return
        b=max(i for i,x in enumerate(BUCKETS[:-1]) if chance>=x)
        c=self.cells[(sport,market,b)]; c[0]+=1; c[1]+=chance; c[2]+=won
    def table(self,sport,market):
        rows=[]
        for i in range(len(BUCKETS)-1):
            n,s,w=self.cells.get((sport,market,i),(0,0.0,0))
            if n: rows.append({"from":BUCKETS[i],"to":min(BUCKETS[i+1],1.0),"n":n,"priced":s/n,"won":w/n})
        return rows
    def verdict(self,sport,market):
        """Whether the market may be used, and how its legs did against their prices overall."""
        rows=self.table(sport,market); n=sum(r["n"] for r in rows)
        if n<MIN_TESTED: return {"usable":False,"n":n,"why":f"only {n} settled legs at 50% or more"}
        priced=sum(r["priced"]*r["n"] for r in rows)/n; won=sum(r["won"]*r["n"] for r in rows)/n
        se=math.sqrt(max(won*(1-won),1e-6)/n); gap=won-priced
        note=f"won {won:.1%} against {priced:.1%} priced over {n} legs, so its chances are lowered to match" if gap<-2*se else None
        return {"usable":True,"n":n,"priced":round(priced,4),"won":round(won,4),"gap":round(gap,4),"se":round(se,4),"why":note}
    def refuses(self,sport,market,chance):
        """The reason a leg of this chance is refused, or None."""
        if chance<0.5: return None
        b=max(i for i,x in enumerate(BUCKETS[:-1]) if chance>=x)
        n,s,w=self.cells.get((sport,market,b),(0,0.0,0))
        if n<MIN_GROUP: return None
        won,priced=w/n,s/n; se=math.sqrt(max(won*(1-won),1e-6)/n)
        return f"legs priced {BUCKETS[b]:.0%}-{min(BUCKETS[b+1],1):.0%} won {won:.1%} against {priced:.1%} over {n}" if won-priced<-2*se else None
    def adjust(self,sport,market,chance):
        """The chance to use: the price's chance, lowered by the market's gap when it is negative."""
        rows=self.table(sport,market); n=sum(r["n"] for r in rows)
        if chance<0.5 or not n: return chance
        gap=sum((r["won"]-r["priced"])*r["n"] for r in rows)/n
        return max(chance+(n/(n+PRIOR))*min(gap,0.0),0.01)
    def dump(self):
        markets=sorted({(s,m) for s,m,_ in self.cells})
        return {f"{s}/{m}":{"verdict":self.verdict(s,m),"buckets":self.table(s,m)} for s,m in markets}
