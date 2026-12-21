"""Finished and upcoming games with DraftKings money lines for American sports, from ESPN's free
scoreboard and summary endpoints, this season and last.

Writes games.json (every game), odds.json (money lines, spread and total) and players.json (each
side's most-used players) for finished games. Both are cached: a finished game's do not change, so
only new games are fetched. Not committed.

A month or day that will not load stops the run, as in the football collector: carrying on would
drop its games silently and the refit would fit on a gap."""
import json,os,sys,datetime as dt,concurrent.futures as cf
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),"..","engine"))
from collect import get,decimal,markets

HERE=os.path.dirname(os.path.abspath(__file__))
SITE="https://site.api.espn.com/apis/site/v2/sports"
# league -> (sport, ESPN group for a full college schedule, read day by day). College scoreboards
# show only featured games unless asked for the whole division, and are too big for one month.
LEAGUES={
    "nba":("basketball",None),"wnba":("basketball",None),
    "mens-college-basketball":("basketball",50),"womens-college-basketball":("basketball",50),
    "nhl":("hockey",None),
    "nfl":("football",None),"college-football":("football",80),"cfl":("football",None),"ufl":("football",None),
    "mlb":("baseball",None),
}
FIRST_MONTH="202503"   # covers last season everywhere: MLB 2025, NFL 2025, NBA and NHL 2025-26

def months(today=None):
    today=today or dt.date.today(); y,m=int(FIRST_MONTH[:4]),int(FIRST_MONTH[4:])
    end=(today.year+(today.month==12),today.month%12+1); out=[]
    while (y,m)<=end:
        out.append("%d%02d"%(y,m)); y,m=(y+1,1) if m==12 else (y,m+1)
    return out

def periods(league):
    """The date arguments to read a league with: months, or days for a college league."""
    if LEAGUES[league][1] is None: return months()
    out=[]
    for m in months():
        d=dt.date(int(m[:4]),int(m[4:]),1)
        while d.month==int(m[4:]): out.append(d.strftime("%Y%m%d")); d+=dt.timedelta(days=1)
    return out

def scoreboard(args):
    league,when=args; sport,group=LEAGUES[league]
    url=f"{SITE}/{sport}/{league}/scoreboard?dates={when}&limit=1000"+(f"&groups={group}" if group else "")
    d=get(url)
    if d is None: raise RuntimeError(f"ESPN scoreboard did not load: {league} {when}")
    out=[]
    for e in d.get("events",[]):
        season=e.get("season") or {}
        if season.get("type")==1: continue                       # preseason: no meaning, few prices
        # ESPN sometimes includes a placeholder without a matchup. Do not
        # discard the rest of the board or silently lose a completed result.
        comp=(e.get("competitions") or [{}])[0] or {}
        st=(e.get("status") or comp.get("status") or {}).get("type") or {}
        c={x.get("homeAway"):x for x in comp.get("competitors") or []}
        if not all((c.get(side,{}).get("team") or {}).get("id") for side in ("home","away")):
            reason=f"{league} {when} event {e.get('id')}: missing matchup"
            if st.get("completed"): raise RuntimeError(reason)
            print("Skipping",reason,file=sys.stderr)
            continue
        done=st["completed"]
        out.append({"league":league,"sport":sport,"id":e["id"],"date":e["date"],"season":season.get("year"),
            "stage":season.get("slug"),"playoff":season.get("type")==3,"neutral":bool(comp.get("neutralSite")),
            "venue":(comp.get("venue") or {}).get("fullName"),
            "state":st["state"],"done":done,"finish":st.get("shortDetail"),
            "hid":c["home"]["team"]["id"],"aid":c["away"]["team"]["id"],
            "home":c["home"]["team"].get("displayName"),"away":c["away"]["team"].get("displayName"),
            "hs":int(float(c["home"].get("score") or 0)) if done else None,"as":int(float(c["away"].get("score") or 0)) if done else None})
    return out

def summary(g):
    return get(f"{SITE}/{g['sport']}/{g['league']}/summary?event={g['id']}")

def prices(s):
    """Decimal money lines for home and away, the spread (home line, with both prices), the total
    with over and under prices, and the opening money lines, or None."""
    for o in ((s or {}).get("pickcenter") or (s or {}).get("odds") or []):
        h,a=(decimal((o.get(k) or {}).get("moneyLine")) for k in ("homeTeamOdds","awayTeamOdds"))
        if h and a and min(h,a)>1:
            return {"H":h,"A":a,"line":o.get("overUnder"),"over":decimal(o.get("overOdds")),"under":decimal(o.get("underOdds")),**markets(o)}
    return None

def _toi(v):
    try: m,sec=str(v).split(":"); return int(m)+int(sec)/60
    except ValueError: return 0.0
def _num(v):
    try: return float(str(v).split("/")[-1])
    except ValueError: return 0.0
def _ranked(cat,label,conv,n):
    """The n players with the highest `label` in one box-score category, ignoring zeros."""
    keys=cat.get("labels") or cat.get("keys") or []
    if label not in keys: return []
    i=keys.index(label)
    scored=[(conv(a["stats"][i]) if len(a.get("stats") or [])>i else 0.0,(a.get("athlete") or {}).get("displayName")) for a in cat.get("athletes",[])]
    scored=[(x,p) for x,p in scored if p]
    return [(x,p) for x,p in sorted(scored,reverse=True)[:n] if x>0]

def most_used(s):
    """{"home"|"away": [players]}: who carried each side in a finished game. Basketball: the three
    with most minutes. Hockey: the three skaters with most ice time and the goalie who played most.
    Football: the leading passer, rusher and receiver. Baseball: none (the money line already
    prices the starting pitcher). Used to tell a key player's absence from a squad player's."""
    side={}
    for c in ((((s or {}).get("header") or {}).get("competitions") or [{}])[0]).get("competitors",[]): side[c["team"]["id"]]=c["homeAway"]
    out={}
    for t in ((s or {}).get("boxscore") or {}).get("players",[]):
        v=side.get(t["team"]["id"])
        if not v: continue
        top,skaters=[],[]
        for cat in t.get("statistics",[]):
            name=cat.get("name")
            if name in ("forwards","defenses","skaters"): skaters+=_ranked(cat,"TOI",_toi,99)
            elif name in ("goalies","goaltending"): top+=[p for _,p in _ranked(cat,"TOI",_toi,1)]
            elif name=="passing": top+=[p for _,p in _ranked(cat,"C/ATT",_num,1)]
            elif name=="rushing": top+=[p for _,p in _ranked(cat,"CAR",_num,1)]
            elif name=="receiving": top+=[p for _,p in _ranked(cat,"REC",_num,1)]
            else: top+=[p for _,p in _ranked(cat,"MIN",_num,3)]
        top+=[p for _,p in sorted(skaters,reverse=True)[:3]]
        out[v]=list(dict.fromkeys(top))
    return out if len(out)==2 else None

def absences(s):
    """{"home"|"away": [(player, status)]}: players ESPN lists as Out or Doubtful for a game."""
    side={}
    for c in ((((s or {}).get("header") or {}).get("competitions") or [{}])[0]).get("competitors",[]): side[c["team"]["id"]]=c["homeAway"]
    out={"home":[],"away":[]}
    for t in (s or {}).get("injuries") or []:
        v=side.get(t["team"]["id"])
        if v: out[v]+=[((i.get("athlete") or {}).get("displayName"),i.get("status")) for i in t.get("injuries",[]) if i.get("status") in ("Out","Doubtful")]
    return out

if __name__=="__main__":
    os.chdir(HERE)
    with cf.ThreadPoolExecutor(6) as ex:
        rows=[r for chunk in ex.map(scoreboard,[(lg,p) for lg in LEAGUES for p in periods(lg)]) for r in chunk]
    rows=list({r["id"]:r for r in rows}.values())
    cache=json.load(open("odds.json")) if os.path.exists("odds.json") else {}
    used=json.load(open("players.json")) if os.path.exists("players.json") else {}
    cache={k:v for k,v in cache.items() if v is None or "hcap" in v}          # prices stored before every market was kept
    need=[r for r in rows if r["done"] and (r["id"] not in cache or r["id"] not in used)]
    print(f"{len(rows)} games, fetching prices for {len(need)}",flush=True)
    with cf.ThreadPoolExecutor(8) as ex:
        for k,(r,s) in enumerate(zip(need,ex.map(summary,need)),1):
            cache[r["id"]]=prices(s)
            try: used[r["id"]]=most_used(s)
            except (KeyError,TypeError,IndexError,AttributeError): used[r["id"]]=None   # an odd box score: no key players, not a stopped run
            if k%2000==0: json.dump(cache,open("odds.json","w")); json.dump(used,open("players.json","w")); print(k,flush=True)
    json.dump(cache,open("odds.json","w")); json.dump(used,open("players.json","w")); json.dump(rows,open("games.json","w"))
    for lg in LEAGUES:
        d=[r for r in rows if r["league"]==lg and r["done"]]
        for s in sorted({r["season"] for r in d}):
            x=[r for r in d if r["season"]==s]
            print(f"{lg} {s}: {len(x)} finished, {sum(1 for r in x if cache.get(r['id']))} with prices")
