"""Every other football competition for the Predictions tab, UEFA's cups among them: three home ·
draw · away forecasts per game, kept from before kickoff and scored once the game is played.

usage: football_predictions.py [--board research/out/weekly.json] [--analyst-log research/out/analyst_log.json]
                               [--log research/out/football_forecasts.json] [--out research/out/football_predictions.json]

Per game:
  Analyst  the price-free forecast (research/analyst/predict.py): with the confirmed line-ups where
           they were out before kickoff, else the early one. Its own log keeps the last one before kickoff.
  Market   DraftKings' 1X2 price without its margin, as the board had it.
  Engine   the chance the picks use: the market, then the engine's calibration (weekly.py).
  Rating   the team rating (Elo) and
  Goals    the goals model (Dixon-Coles) the ten leagues show, with their frozen settings, on league
           games only (football_models.py). Not tested outside the ten leagues: the record scores them.
The ten leagues the frozen LightGBM model forecasts stay in the table above this one, its study
unchanged (TODO: new leagues are a separately registered model version), so they are left out here.

The log (football_forecasts.json, kept in the daily run's cache) holds each board game's Market and
Engine, and each game's Rating and Goals, as of the last run before its kickoff and never changes them after. Before the log began,
Market comes from the Analyst's log, which keeps the board's market beside its own forecast, and
Engine is missing. A game settles on 90 minutes, as the picks do: one decided in extra time or on
penalties was a draw."""
import json,math,os,sys,datetime as dt
from collections import defaultdict

HERE=os.path.dirname(os.path.abspath(__file__))
ROOT=os.path.join(HERE,"..")
# The frozen model's ten leagues (src/forward/dataset.ts FORWARD_COMPETITIONS), in the board's codes.
FROZEN={"eng.1","esp.1","ita.1","ger.1","fra.1","tur.1","ned.1","por.1","gre.1","sco.1"}
SHOW_PAST_DAYS=7; KEEP_DAYS=60
SOURCES=("analyst","market","engine","rating","goals")

def three(legs,key):
    """Home, draw and away from a board game's winner legs (f: the market's margin-free chance, c: the engine's), summing to 1."""
    by={l["s"]:l[key] for l in legs if l["m"]=="winner" and l["s"] in ("home","draw","away")}
    if len(by)<3 or not all(by.values()): return None
    t=by["home"]+by["draw"]+by["away"]
    return [round(by["home"]/t,4),round(by["draw"]/t,4),round(by["away"]/t,4)]

def update(log,board,now,models=None,analyst=None):
    """Adds or refreshes the Market and Engine of the board's football games not yet started, and the
    Rating and Goals of those and of the Analyst's games not yet started."""
    models=models or {}
    for g in board:
        if g.get("sport")!="soccer" or g["competition"] in FROZEN or g["kickoff"]<=now: continue
        market,engine=three(g["legs"],"f"),three(g["legs"],"c")
        if market: log[g["id"]]={"id":g["id"],"league":g["competition"],"kickoff":g["kickoff"],"home":g["home"],"away":g["away"],"market":market,"engine":engine,"at":now}
    for gid,a in (analyst or {}).items():
        if gid in log or a["league"] in FROZEN or a["kickoff"]<=now or gid not in models: continue
        log[gid]={"id":gid,"league":a["league"],"kickoff":a["kickoff"],"home":a["home"],"away":a["away"],"market":None,"engine":None,"at":now}
    for gid,v in log.items():
        if v["kickoff"]>now and gid in models:
            v["rating"]=models[gid].get("rating"); v["goals"]=models[gid].get("goals"); v["at"]=now
    return log

def outcome(m):
    """0 home, 1 draw, 2 away on 90 minutes, or None before the end."""
    if m.get("hs") is None or m.get("state")!="post": return None
    if m.get("finish") in ("AET","FT-Pens") or m["hs"]==m["as"]: return 1
    return 0 if m["hs"]>m["as"] else 2

def rows(log,analyst,matches,now):
    """Every game in either log from the past week on: its three forecasts and, once played, its score."""
    since=(dt.datetime.fromisoformat(now.replace("Z","+00:00"))-dt.timedelta(days=SHOW_PAST_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    out={}
    for gid,a in analyst.items():
        if a["league"] in FROZEN: continue
        p=(a.get("confirmed") or a.get("early") or {}).get("p")
        out[gid]={"id":gid,"league":a["league"],"kickoff":a["kickoff"],"home":a["home"],"away":a["away"],"analyst":p,"market":a.get("market"),"engine":None,"rating":None,"goals":None}
    for gid,v in log.items():
        r=out.setdefault(gid,{"id":gid,"league":v["league"],"kickoff":v["kickoff"],"home":v["home"],"away":v["away"],"analyst":None,"market":None,"engine":None})
        if v.get("market"): r["market"]=v["market"]; r["engine"]=v.get("engine")
        r["rating"]=v.get("rating"); r["goals"]=v.get("goals")
    for gid,r in out.items():
        m=matches.get(gid)
        if m: r["kickoff"]=m["date"]
        y=outcome(m) if m else None
        if y is not None: r.update(hs=m["hs"],as_=m["as"],won=y)
    return sorted(out.values(),key=lambda r:(r["kickoff"],r["league"],r["home"])),since

def record(rs):
    """Per competition and over all, settled games: how often each source's likeliest result came
    in, and its log-loss (lower is better; the market's is the bar to beat)."""
    groups=defaultdict(list)
    for r in rs:
        if r.get("won") is not None: groups[r["league"]].append(r); groups["all"].append(r)
    out={}
    for k,xs in groups.items():
        entry={"n":len(xs)}
        for src in SOURCES:
            have=[r for r in xs if r.get(src)]
            if not have: continue
            hit=sum(max(range(3),key=lambda i:r[src][i])==r["won"] for r in have)
            ll=-sum(math.log(min(max(r[src][r["won"]],1e-6),1)) for r in have)/len(have)
            entry[src]={"n":len(have),"hit":round(hit/len(have),4),"logloss":round(ll,4)}
        out[k]=entry
    return out

def build(board,analyst,matches,log,now,models=None):
    log=update(log,board,now,models,analyst)
    cut=(dt.datetime.fromisoformat(now.replace("Z","+00:00"))-dt.timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    log={k:v for k,v in log.items() if v["kickoff"]>=cut}
    all_rows,since=rows(log,analyst,matches,now)
    shown=[r for r in all_rows if r["kickoff"]>=since]
    leagues=sorted({r["league"] for r in shown})
    return log,{"built":now,"leagues":leagues,"games":shown,"record":record(all_rows),
                "since":min((r["kickoff"] for r in all_rows if r.get("won") is not None),default=None)}

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    out_dir=os.path.join(ROOT,"out")
    board_path=arg("--board",os.path.join(out_dir,"weekly.json")); analyst_path=arg("--analyst-log",os.path.join(out_dir,"analyst_log.json"))
    log_path=arg("--log",os.path.join(out_dir,"football_forecasts.json")); out_path=arg("--out",os.path.join(out_dir,"football_predictions.json"))
    load=lambda p,d:json.load(open(p)) if os.path.exists(p) else d
    board=load(board_path,{}).get("board",{}).get("games",[])
    matches={m["id"]:m for m in load(os.path.join(ROOT,"engine","matches.json"),[])}
    now=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    analyst=load(analyst_path,{})
    upcoming=[g["id"] for g in board if g.get("sport")=="soccer" and g["competition"] not in FROZEN and g["kickoff"]>now]
    upcoming+=[gid for gid,a in analyst.items() if a["league"] not in FROZEN and a["kickoff"]>now]
    try:
        import football_models
        models=football_models.forecasts(list(matches.values()),upcoming,now)
    except Exception as error:  # the log and the other forecasts still go out without them
        print(f"Team rating and goals model skipped: {error!r}"); models={}
    log,out=build(board,analyst,matches,load(log_path,{}),now,models)
    json.dump(log,open(log_path,"w")); json.dump(out,open(out_path,"w"),ensure_ascii=False)
    print(f"{len(out['games'])} games shown in {len(out['leagues'])} competitions, {len(log)} in the log, {len(models)} with the team rating or goals model")

if __name__=="__main__":
    main()
