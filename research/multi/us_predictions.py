"""Basketball, hockey and American football forecasts for the Predictions tab, kept
from before kickoff and scored once the game is played.

usage: us_predictions.py [--board research/out/weekly.json] [--log research/out/us_forecasts.json]
                         [--out research/out/us_predictions.json]

Per game, the home side's chance from
  Elo      the engine's own rating of the two teams (us_engine.features), from earlier games only;
  Market   DraftKings' money line without its margin (power method);
  Engine   the chance the picks use: the market, then the engine's calibration (weekly.py).
  NFL blend   the mean of the margin-free moneyline and spread probabilities, for comparison.
The engine's refits (REFITS.md) test Elo and the other factors against the market on months they
have not seen; so far the market has won in every league, so Engine starts from Market.

The log (us_forecasts.json, kept in the daily run's cache) holds each board game's chances as of
the last run before its kickoff and never changes them after. Games the log missed in the last
week (the NBA, the NFL and college football, before this existed) are worked out from the
finished games and their DraftKings prices, Elo again from earlier games only, and marked "late".
College basketball has a hundred games some days, so only those on the board are shown."""
import json,math,os,sys,datetime as dt
from collections import defaultdict

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
from us_engine import features,fair2,SPORT

LEAGUES=["nba","mens-college-basketball","nhl","nfl","college-football"]
BACKFILL={"nba","nhl","nfl","college-football"}
SHOW_PAST_DAYS=7; KEEP_DAYS=60

def elo_chance(f):
    """The home side's chance from the Elo gap (us_engine's f["elo"] is the gap in hundreds, home edge included)."""
    return 1/(1+10**(-f["elo"]*100/400))

def board_entry(g,elo,now):
    """A board game's chances from its winner legs: f is the market's margin-free chance, c the engine's."""
    leg={l["s"]:l for l in g["legs"] if l["m"]=="winner" and l["s"] in ("home","away")}
    if "home" not in leg or "away" not in leg: return None
    return {"id":g["id"],"league":g["competition"],"kickoff":g["kickoff"],"home":g["home"],"away":g["away"],
            "elo":None if elo is None else round(elo,4),
            "market":round(leg["home"]["f"]/(leg["home"]["f"]+leg["away"]["f"]),4),
            "engine":round(leg["home"]["c"]/(leg["home"]["c"]+leg["away"]["c"]),4),
            "at":now}

def nfl_slope(board, now):
    """Fit only when the upcoming board has an NFL game. Never hold up the other forecasts."""
    if not any(g["competition"] == "nfl" and g["kickoff"] > now for g in board):
        return None
    from nfl_ratings import board_slope
    cutoff = dt.date.fromisoformat(now[:10]).replace(day=1)
    try:
        return board_slope(cutoff)
    except (OSError, ValueError, KeyError, RuntimeError) as exc:
        print(f"NFL spread fit unavailable ({type(exc).__name__})", file=sys.stderr)
        return None


def add_nfl_blend(entry, game, fixture, slope):
    """Only publish a live two-price forecast, matched to the scheduled ESPN sides and time."""
    if slope is None or not fixture or fixture.get("state") != "pre" or fixture.get("done"):
        return
    if fixture["league"] != "nfl" or (fixture["date"], fixture["home"], fixture["away"]) != (
        game["kickoff"], game["home"], game["away"]
    ):
        return
    from nfl_ratings import home_points, price_forecast
    forecast = price_forecast(entry["market"], home_points(game["legs"]), slope)
    if forecast:
        entry["nflBlend"] = round(forecast["blend"], 4)


def update(log,board,games,odds,now,slope=None):
    """Adds or refreshes the board's games not yet started, and works out the past week's missing ones."""
    elo={g["id"]:elo_chance(f) for g,f,_ in features(games)}
    scheduled = {g["id"]: g for g in games if g["league"] == "nfl"}
    started=lambda iso:iso<=now
    for g in board:
        if g["competition"] not in LEAGUES or started(g["kickoff"]): continue
        e=board_entry(g,elo.get(g["id"]),now)
        if e:
            if g["competition"] == "nfl":
                add_nfl_blend(e, g, scheduled.get(g["id"]), slope)
            log[g["id"]] = e
    since=(dt.datetime.fromisoformat(now.replace("Z","+00:00"))-dt.timedelta(days=SHOW_PAST_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    for g in games:
        if g["league"] not in BACKFILL or g["id"] in log or g.get("hs") is None or not since<=g["date"]<=now: continue
        o=odds.get(g["id"])
        if not o or g["id"] not in elo: continue
        q=fair2(o["H"],o["A"])[0]
        log[g["id"]]={"id":g["id"],"league":g["league"],"kickoff":g["date"],"home":g["home"],"away":g["away"],
                      "elo":round(elo[g["id"]],4),"market":round(q,4),"engine":round(q,4),"at":None,"late":True}
    cut=(dt.datetime.fromisoformat(now.replace("Z","+00:00"))-dt.timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    for k in [k for k,v in log.items() if v["kickoff"]<cut]: del log[k]
    return log

def settle(log,games):
    """Each logged game with its score once ESPN has it: hs, as and won (1 home, 0 away, 0.5 a tie)."""
    by={g["id"]:g for g in games}
    out=[]
    for v in log.values():
        g=by.get(v["id"]); row=dict(v)
        if "nflBlend" in row and (not g or (g["date"], g["home"], g["away"]) != (
            row["kickoff"], row["home"], row["away"]
        )):
            row.pop("nflBlend")
        if g and g.get("hs") is not None and g.get("state")=="post":
            row.update(hs=g["hs"],as_=g["as"],won=1.0 if g["hs"]>g["as"] else 0.0 if g["hs"]<g["as"] else 0.5)
        out.append(row)
    return sorted(out,key=lambda r:(r["kickoff"],r["league"],r["home"]))

def record(rows):
    """Per league and over all, for settled games without a tie: how often each source's favourite won,
    and its log-loss (lower is better; the market's is the bar to beat)."""
    groups=defaultdict(list)
    for r in rows:
        if r.get("won") in (0.0,1.0): groups[r["league"]].append(r); groups["all"].append(r)
    out={}
    for k,rs in groups.items():
        entry={"n":len(rs)}
        for src in ("elo","market","engine","nflBlend"):
            have=[r for r in rs if r.get(src) is not None]
            if not have: continue
            hit=sum((r[src]>=0.5)==(r["won"]==1.0) for r in have)
            ll=-sum(math.log(min(max(r[src] if r["won"]==1.0 else 1-r[src],1e-6),1-1e-6)) for r in have)/len(have)
            entry[src]={"n":len(have),"hit":round(hit/len(have),4),"logloss":round(ll,4)}
        out[k]=entry
    return out

def build(board,games,odds,log,now,slope=None):
    log=update(log,board,games,odds,now,slope)
    rows=settle(log,games)
    since=(dt.datetime.fromisoformat(now.replace("Z","+00:00"))-dt.timedelta(days=SHOW_PAST_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    shown=[r for r in rows if r["kickoff"]>=since]
    return log,{"built":now,"leagues":LEAGUES,"games":shown,"record":record(rows),
                "since":min((r["kickoff"] for r in rows),default=None)}

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    root=os.path.join(HERE,"..","out")
    board_path=arg("--board",os.path.join(root,"weekly.json")); log_path=arg("--log",os.path.join(root,"us_forecasts.json"))
    out_path=arg("--out",os.path.join(root,"us_predictions.json"))
    board=json.load(open(board_path)).get("board",{}).get("games",[]) if os.path.exists(board_path) else []
    games=json.load(open(os.path.join(HERE,"games.json")))
    odds=json.load(open(os.path.join(HERE,"odds.json"))) if os.path.exists(os.path.join(HERE,"odds.json")) else {}
    log=json.load(open(log_path)) if os.path.exists(log_path) else {}
    now=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    slope = nfl_slope(board, now)
    # Recheck kickoff after any network request for the historical fit.
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    log,out=build(board,games,odds,log,now,slope)
    print(f'{sum("nflBlend" in g for g in out["games"])} NFL blend forecasts shown')
    json.dump(log,open(log_path,"w")); json.dump(out,open(out_path,"w"))
    print(f"{len(out['games'])} games shown, {len(log)} in the log")

if __name__=="__main__":
    main()
