"""Winner picks across every competition the collector reads, for a kickoff window.

usage: picks.py FROM TO [--min 0.50]   (dates as YYYY-MM-DD, UTC)

Chances
  League games (collect.LEAGUES): the refitted engine in weights.json.
  All other competitions, including the Americas cups and Colombian Primera A: the
  bookmakers' prices without the margin, alone. Nothing was
  fitted on these games, so no fitted factor is applied to them.

Rules, the same everywhere
  One pick per match: the side with the higher chance, if it reaches --min.
  Held back when the backed side is cold (4 or fewer points from its last 5 league games),
  has lost its last 3 league games, or meets a side that is hot (11 or more points).
  Form always comes from league games this season, so a club's cup form is its league form.
  A national team's form is its last five Nations League games, whatever the stage.
  A club outside the collected leagues (a lower-division side in a cup) has no form here,
  and that is reported, not treated as neutral.

Top 5 v bottom 5
  Leagues: the league table. UEFA: the 36-team league-phase table. MLS: the regular-season
  table. Domestic cups and the Nations League have no shared table, so never.

Settling
  Cup ties and MLS playoff games settle on 90 minutes. A finish of AET or FT-Pens means the
  score was level after 90, so a winner pick on that game lost.

Needs collect.py's matches.json. Fetches current prices for the window only."""
import json,sys,os,datetime as dt,concurrent.futures as cf
from collections import defaultdict
from data import HERE
from engine import features,fair,MIN_GAMES
from model import predict
from collect import LEAGUES,UEFA,CUPS,OTHER_LEAGUES,NATIONS,season_of,odds as fetch_odds
sys.path.insert(0,os.path.dirname(HERE))
import matchup, past_results

COLD,HOT=4,11
def points(form): return sum(3 if r=="W" else 1 if r=="D" else 0 for r in form)
def result(g,c): return "W" if g>c else "D" if g==c else "L"
def regular(m):
    if m["league"]=="col.1": return m.get("stage") in ("apertura","clausura")
    return m["league"] not in OTHER_LEAGUES or (m.get("stage") or "regular-season")=="regular-season"

def can_go_to_extra_time(kind,m):
    stage=m.get("stage") or ""
    if kind=="other_league": return not regular(m)
    return kind in ("cup","uefa","nations") and "league" not in stage and stage!="group-stage"

def league_form(matches):
    """team id -> [(date, league, season, result)] from finished league games, oldest first.
    A national team's are its Nations League games, all stages."""
    out=defaultdict(list)
    for m in sorted(matches,key=lambda m:m["date"]):
        if m["league"] not in LEAGUES+OTHER_LEAGUES+NATIONS or m.get("hs") is None or not regular(m): continue
        out[m["hid"]].append((m["date"],m["league"],m["season"],result(m["hs"],m["as"])))
        out[m["aid"]].append((m["date"],m["league"],m["season"],result(m["as"],m["hs"])))
    return out

def form_before(hist,team,kickoff):
    """Last five league results this season before kickoff, from the club's latest league."""
    past=[x for x in hist.get(team,[]) if x[0]<kickoff]
    if not past: return None
    lg=past[-1][1]; s=season_of(lg,kickoff)
    return "".join(r for d,l,ss,r in past if l==lg and ss==s)[-5:] or None

def table_before(matches,league,kickoff,stage=None):
    """team id -> (rank, teams) from finished games this season before kickoff, with games played."""
    s=season_of(league,kickoff); rows=defaultdict(lambda:[0,0,0,0])   # points, goal difference, scored, played
    for m in matches:
        if league=="col.1" and m.get("stage")!=stage: continue
        if m["league"]!=league or m.get("hs") is None or m["date"]>=kickoff or m["season"]!=s or not regular(m): continue
        for t,g,c in ((m["hid"],m["hs"],m["as"]),(m["aid"],m["as"],m["hs"])):
            r=rows[t]; r[0]+=3 if g>c else 1 if g==c else 0; r[1]+=g-c; r[2]+=g; r[3]+=1
    order=sorted(rows,key=lambda t:(-rows[t][0],-rows[t][1],-rows[t][2]))
    return {t:(i+1,len(order),rows[t][3]) for i,t in enumerate(order)}

def build(start,end,floor=0.50):
    """Picks, held-back picks and unpriced games for kickoffs from `start` to `end` (UTC dates)."""
    at=lambda f:os.path.join(HERE,f)
    W=json.load(open(at("weights.json")))
    matches=json.load(open(at("matches.json"))); stats=json.load(open(at("stats.json"))) if os.path.exists(at("stats.json")) else {}
    window=lambda m:m.get("hs") is None and start<=m["date"][:10]<=end
    league={m["id"]:(f,c) for m,f,c in features(matches,set(LEAGUES),W["carry"],stats) if window(m)}
    due=[m for m in matches if window(m) and m["state"]=="pre" and (m["league"] in LEAGUES+CUPS+OTHER_LEAGUES+NATIONS)]
    due.sort(key=lambda m:m["date"])
    with cf.ThreadPoolExecutor(8) as ex: prices=list(ex.map(fetch_odds,due))
    hist=league_form(matches); tables={}; past=past_results.games("football"); tech=matchup.Index(matches,stats,past=past)
    seen={m["id"] for m in matches}  # built once: inside the comprehension it was rebuilt for every past game (about 2 minutes a run)
    strength=matchup.Strength(matches+[x for x in past if x["id"] not in seen],True,set(LEAGUES+OTHER_LEAGUES))
    picks,held,unpriced,priced=[],[],[],[]
    for m,o in zip(due,prices):
        kind="league" if m["league"] in LEAGUES else "uefa" if m["league"] in UEFA else "other_league" if m["league"] in OTHER_LEAGUES else "nations" if m["league"] in NATIONS else "cup"
        rank=None
        if kind=="league" and m["id"] in league: rank=league[m["id"]][1]["rank"]
        elif kind in ("uefa","other_league"):
            key=(m["league"],m["date"][:10],m.get("stage"))
            if key not in tables: tables[key]=table_before(matches,m["league"],m["date"],m.get("stage"))
            t=tables[key]; h,a=t.get(m["hid"]),t.get(m["aid"])
            if h and a and min(h[2],a[2])>=MIN_GAMES: rank=(h[0],a[0],h[1])
        t5b5=lambda mine,theirs:rank is not None and (rank[0]<=5 and rank[1]>rank[2]-5 if mine=="home" else rank[1]<=5 and rank[0]>rank[2]-5)
        base={"id":m["id"],"sport":"soccer","competition":m["league"],"kind":kind,"stage":m.get("stage"),"kickoff":m["date"],"home":m["home"],"away":m["away"],
              "rank":None if rank is None else {"home":rank[0],"away":rank[1],"of":rank[2]}}
        if not o:
            unpriced.append({**base,"top5_v_bottom5":t5b5("home",0) or t5b5("away",0)}); continue
        if kind=="league" and m["id"] in league: p=[float(x) for x in predict(W["theta"],[{"odds":o,"f":league[m["id"]][0]}],W["features"])[0]]; source="engine"
        else: p=fair(o); source="bookmakers"
        fh,fa=form_before(hist,m["hid"],m["date"]),form_before(hist,m["aid"],m["date"])
        hold=lambda mine,theirs:[w for w,hit in (("backed side cold",mine and len(mine)==5 and points(mine)<=COLD),
                             ("backed side lost its last 3",mine and mine.endswith("LLL")),
                             ("opponent hot",theirs and len(theirs)==5 and points(theirs)>=HOT)) if hit]
        # Every priced game, with the reasons a leg backing either side would be held back. Totals
        # back neither side, so the side rules do not apply to them.
        priced.append({**base,"prices":o,"winner":[p[0],p[2]],"chance_from":source,"form":{"home":fh,"away":fa},"tech":matchup.game(tech,m,strength),
                       "hold":{"home":hold(fh,fa),"away":hold(fa,fh),"total":[]},"top5_v_bottom5":{"home":t5b5("home",0),"away":t5b5("away",0)},
                       "can_go_to_extra_time":can_go_to_extra_time(kind,m)})
        side,i=("home",0) if p[0]>=p[2] else ("away",2)
        if p[i]<floor: continue
        mine,theirs=(fh,fa) if side=="home" else (fa,fh)
        why=hold(mine,theirs)
        leg={**base,"pick":(m["home"] if side=="home" else m["away"])+" to win","side":side,"chance":round(p[i],3),"chance_from":source,
             "price":round(o["H" if side=="home" else "A"],2),"form":{"home":fh,"away":fa},"top5_v_bottom5":t5b5(side,0),
             "can_go_to_extra_time":can_go_to_extra_time(kind,m),
             "no_form":[n for n,f in ((m["home"],fh),(m["away"],fa)) if not f]}
        (held if why else picks).append({**leg,"held_because":why} if why else leg)
    picks.sort(key=lambda l:-l["chance"])
    return {"window":[start,end],"min":floor,"games":len(due),"priced":sum(1 for o in prices if o),
            "expected_wins":round(sum(l["chance"] for l in picks),1),"picks":picks,"held_back":held,"unpriced":unpriced,"priced_games":priced}

if __name__=="__main__":
    floor=float(sys.argv[sys.argv.index("--min")+1]) if "--min" in sys.argv else 0.50
    json.dump(build(sys.argv[1],sys.argv[2],floor),sys.stdout,indent=1,ensure_ascii=False)
