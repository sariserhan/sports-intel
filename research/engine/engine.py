"""Features for the pick engine. Each match's features use only earlier matches.

A team's table, form and streak come from its current season alone. Its rating starts each
season from a share (`carry`) of last season's final rating, pulled toward the league
average; promoted teams start near the level of the teams that went down. Every match this
season then moves the rating, so early on it leans on last season and by spring on this one."""
import math,datetime as dt
from collections import defaultdict

TABLE_FEATURES=["elo","form","top5_v_bottom5","bottom5_v_top5","home_lost3","away_lost3"]
# From shots and possession: how well a side plays, not only what it scored (ESPN has no xG).
STAT_FEATURES=["chances","chances_last5","possession","luck"]
FEATURES=TABLE_FEATURES+STAT_FEATURES
MIN_GAMES=4          # both sides need this many league games this season
K=20; HOME_ELO=60    # rating step and home edge, the usual club-Elo values

def fair(o):
    """Bookmaker prices without the margin, by the power method: the margin falls more on
    long shots than on favourites, as it does in practice."""
    r=[1/o["H"],1/o["D"],1/o["A"]]
    if sum(r)<=1: t=sum(r); return [x/t for x in r]
    lo,hi=1.0,4.0
    for _ in range(60):
        k=(lo+hi)/2
        lo,hi=(k,hi) if sum(x**k for x in r)>1 else (lo,k)
    q=[x**((lo+hi)/2) for x in r]; t=sum(q); return [x/t for x in q]

def _points(g,c): return 3 if g>c else 1 if g==c else 0
def _streak(results):
    """Signed run: +n for n wins in a row, -n for n losses, 0 after a draw."""
    s=0
    for g,c in reversed(results):
        r=1 if g>c else -1 if g<c else 0
        if r==0 or (s and (r>0)!=(s>0)): break
        s+=r
    return s

def _mean(xs): return sum(xs)/len(xs) if xs else 0.0
def _chances(r):
    """Shots on target for minus against, per game with statistics."""
    return _mean([x[2]["on_target"]-x[3]["on_target"] for x in r if x[2]])
def _luck(r,per_shot):
    """Goal difference beyond what its shots on target would usually bring, per game."""
    return _mean([(x[0]-per_shot*x[2]["on_target"])-(x[1]-per_shot*x[3]["on_target"]) for x in r if x[2]])

def features(matches, leagues, carry=0.5, stats=None):
    """Yield (match, features, context) for every league match, played or not, once both sides
    have MIN_GAMES this season. Results update the state only after the match is yielded."""
    order=sorted(matches,key=lambda m:m["date"])
    stats=stats or {}
    hist=defaultdict(list)                  # (league, season, team) -> [(goals for, against, own stats, their stats)]
    shot_goals=defaultdict(lambda:[0.0,0.0])  # (league, season) -> [goals, shots on target], for the goals per shot
    elo={}; season_of={}; start={}          # (league, team) -> rating; league -> current season
    for m in order:
        lg=m["league"]
        if lg not in leagues: continue
        s=m["season"]
        if season_of.get(lg)!=s:
            old={t:r for (l,t),r in elo.items() if l==lg}
            for t in old: del elo[(lg,t)]
            mean=sum(old.values())/len(old) if old else 1500.0
            low=sorted(old.values())[:3]; down=sum(low)/len(low) if low else mean
            start[lg]=(old,mean,down); season_of[lg]=s
        old,mean,down=start[lg]
        for t in (m["hid"],m["aid"]):
            if (lg,t) not in elo: elo[(lg,t)]=mean+carry*((old[t] if t in old else down)-mean)
        h,a=hist[(lg,s,m["hid"])],hist[(lg,s,m["aid"])]
        if len(h)>=MIN_GAMES and len(a)>=MIN_GAMES:
            table=sorted(((sum(_points(g,c) for g,c,*_ in r),sum(g-c for g,c,*_ in r),k[2]) for k,r in hist.items() if k[0]==lg and k[1]==s and r),reverse=True)
            rank={t:i+1 for i,(_,_,t) in enumerate(table)}; n=len(table)
            rh,ra=rank[m["hid"]],rank[m["aid"]]
            weights=[1,2,3,4,5]
            form=lambda r:sum(w*(_points(g,c)+0.5*(g-c)) for w,(g,c,*_) in zip(weights,r[-5:]))/sum(weights[:len(r[-5:])])
            sg=shot_goals[(lg,s)]; per_shot=sg[0]/sg[1] if sg[1]>50 else 0.32
            poss=lambda r:_mean([x[2]["possession"] for x in r if x[2] and "possession" in x[2]])
            f={"elo":(elo[(lg,m["hid"])]-elo[(lg,m["aid"])])/100,
               "form":(form(h)-form(a))/3,
               "top5_v_bottom5":1.0 if rh<=5 and ra>n-5 else 0.0,
               "bottom5_v_top5":1.0 if ra<=5 and rh>n-5 else 0.0,
               "home_lost3":1.0 if _streak([x[:2] for x in h])<=-3 else 0.0,
               "away_lost3":1.0 if _streak([x[:2] for x in a])<=-3 else 0.0,
               "chances":(_chances(h)-_chances(a))/3,
               "chances_last5":(_chances(h[-5:])-_chances(a[-5:]))/3,
               "possession":(poss(h)-poss(a))/10,
               "luck":_luck(h,per_shot)-_luck(a,per_shot)}
            yield m,f,{"rank":(rh,ra,n)}
        if m.get("hs") is None: continue
        g,c=m["hs"],m["as"]; st=stats.get(m["id"]) or {}
        hs_,as_=st.get("home"),st.get("away")
        h.append((g,c,hs_,as_)); a.append((c,g,as_,hs_))
        if hs_ and as_: shot_goals[(lg,s)][0]+=g+c; shot_goals[(lg,s)][1]+=hs_["on_target"]+as_["on_target"]
        H,A=(lg,m["hid"]),(lg,m["aid"])
        exp=1/(1+10**(-(elo[H]+HOME_ELO-elo[A])/400)); res=1 if g>c else .5 if g==c else 0
        step=K*(1+math.log1p(abs(g-c)))*(res-exp); elo[H]+=step; elo[A]-=step
