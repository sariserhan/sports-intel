"""The Analyst's match data: each football game's formations, starting elevens and full team
statistics, from ESPN's free match summary. No prices are read here: the Analyst never sees one.

usage: tactics.py [--limit N]     adds every finished game in research/engine/matches.json not yet kept,
                                  and the confirmed line-ups of games starting in the next 3 hours

tactics.json: game id -> {"ps": {home, away} {player id: [goals, assists, shots, on target, yellow, red, taken off]},
                          "f": {home, away} formation ("4-3-3"), "xi": {home, away} [[player id, position, formation place], ...],
                          "st": {home, away} {stat: value}, "sub": {home, away} [player ids who came on], "c": confirmed before kickoff (1) or played (0)}
players.json: player id -> [name, position]
A game is kept only with both teams' statistics or both elevens; ESPN has neither for some cups."""
import concurrent.futures as cf,datetime as dt,gzip,json,os,sys,time,urllib.request

HERE=os.path.dirname(os.path.abspath(__file__))
ENGINE=os.path.join(HERE,"..","engine")
TACTICS=os.path.join(HERE,"tactics.json")
PLAYERS=os.path.join(HERE,"players.json")
# Per player who played: goals, assists, shots, shots on target, yellow and red cards, then 1 if taken off.
# Only players with something to record are kept; a player absent from "ps" played and did none of these.
PLAYER_STATS=("totalGoals","goalAssists","totalShots","shotsOnTarget","yellowCards","redCards")
STATS=("expectedGoals","foulsCommitted","yellowCards","redCards","offsides","wonCorners","saves","possessionPct","totalShots","shotsOnTarget",
       "accuratePasses","totalPasses","accurateCrosses","totalCrosses","totalLongBalls","accurateLongBalls","blockedShots",
       "effectiveTackles","totalTackles","interceptions","totalClearance")

def get(u,tries=4):
    for i in range(tries):
        try:
            r=urllib.request.urlopen(urllib.request.Request(u,headers={"Accept-Encoding":"gzip","User-Agent":"Mozilla/5.0"}),timeout=30);b=r.read()
            return json.loads(gzip.decompress(b) if r.headers.get("Content-Encoding")=="gzip" else b)
        except Exception:
            time.sleep(1+i)
    return None

def num(v):
    try: return float(str(v).replace("%",""))
    except (TypeError,ValueError): return None

def read(s,m,players):
    """One summary -> the kept record, or None. Fills players with names and positions."""
    if not s: return None
    side=lambda tid:"home" if str(tid)==str(m["hid"]) else "away" if str(tid)==str(m["aid"]) else None
    st={}
    for t in (s.get("boxscore") or {}).get("teams",[]):
        v=side(t["team"]["id"])
        vals={x["name"]:num(x.get("displayValue")) for x in t.get("statistics",[]) if x["name"] in STATS}
        if v and vals.get("totalShots") is not None: st[v]={k:x for k,x in vals.items() if x is not None}
    f={}; xi={}; sub={}; ps={}; minutes={}
    for r in s.get("rosters") or []:
        v=side((r.get("team") or {}).get("id"))
        if not v: continue
        if r.get("formation"): f[v]=r["formation"]
        starters=[]; came=[]; mine={}
        for p in r.get("roster") or []:
            a=p.get("athlete") or {}; pid=str(a.get("id") or "")
            if not pid: continue
            pos=(p.get("position") or {}).get("abbreviation") or ""
            players[pid]=[a.get("displayName") or "",pos]
            if p.get("starter"): starters.append([pid,pos,int(p.get("formationPlace") or 0)])
            elif p.get("subbedIn"): came.append(pid)
            else: continue
            x={k["name"]:k.get("value") for k in p.get("stats") or []}
            played = num(x.get("minutesPlayed"))
            if played is not None and 0 <= played <= 130:
                minutes.setdefault(v, {})[pid] = played
            row=[int(x.get(k) or 0) for k in PLAYER_STATS]
            if any(row) or p.get("subbedOut"): mine[pid]=row+[1 if p.get("subbedOut") else 0]
        if len(starters)>=11: xi[v]=starters; sub[v]=came; ps[v]=mine
    info = s.get("gameInfo") or {}
    weather = s.get("weather") or info.get("weather") or {}
    def is_referee(official):
        position = official.get("position")
        name = position.get("name") if isinstance(position, dict) else position
        return str(name).casefold() == "referee"
    ref = next((o.get("displayName") for o in info.get("officials") or [] if is_referee(o)), None)
    extras = {}
    if ref:
        extras["referee"] = ref
    if isinstance(weather, dict):
        for key in ("temperature", "windSpeed", "precipitation"):
            value = num(weather.get(key))
            if value is not None:
                extras[key] = value
    if len(st)<2 and len(xi)<2 and not extras: return None
    complete = {side: values for side, values in minutes.items()
                if side in xi and len(values) == len(xi[side]) + len(sub[side])}
    return {"f":f,"xi":xi,"st":st if len(st)==2 else {},"sub":sub,"ps":ps,
            **({"minutes": complete} if complete else {}), **extras}

def summary(m):
    return get(f"https://site.web.api.espn.com/apis/site/v2/sports/soccer/{m['league']}/summary?event={m['id']}")

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    limit=int(arg("--limit","0"))
    import history
    matches=history.matches_all(json.load(open(os.path.join(ENGINE,"matches.json"))))
    keep=json.load(open(TACTICS)) if os.path.exists(TACTICS) else {}
    players=json.load(open(PLAYERS)) if os.path.exists(PLAYERS) else {}
    now=dt.datetime.now(dt.timezone.utc); soon=(now+dt.timedelta(hours=3)).strftime("%Y-%m-%dT%H:%MZ"); stamp=now.strftime("%Y-%m-%dT%H:%MZ")
    # Played games once; a game about to start is read again each run until its line-ups appear.
    need=[m for m in matches if m.get("hs") is not None and (m["id"] not in keep or "observed" in keep[m["id"]] or keep[m["id"]].get("c") or "ps" not in keep[m["id"]])]
    need.sort(key=lambda m:m["date"],reverse=True)
    coming=[m for m in matches if m.get("hs") is None and stamp<=m["date"][:16]<=soon and not keep.get(m["id"], {}).get("c")]
    if limit: need=need[:limit]
    done=0;t0=time.time()
    with cf.ThreadPoolExecutor(10) as ex:
        for m,s in zip(need+coming,ex.map(summary,need+coming)):
            rec=read(s,m,players)
            if m in coming:
                if rec:
                    keep[m["id"]] = {**rec, "st": {}, "sub": {}, "ps": {}, "c": int(len(rec["xi"]) == 2), "observed": stamp}
                continue
            keep[m["id"]]=rec or {"f":{},"xi":{},"st":{},"sub":{}}
            done+=1
            if done%2000==0:
                json.dump(keep,open(TACTICS,"w"),separators=(",",":")); json.dump(players,open(PLAYERS,"w"),ensure_ascii=False,separators=(",",":"))
                print(f"{done}/{len(need)} in {time.time()-t0:.0f}s",flush=True)
    json.dump(keep,open(TACTICS,"w"),separators=(",",":")); json.dump(players,open(PLAYERS,"w"),ensure_ascii=False,separators=(",",":"))
    full=sum(1 for v in keep.values() if len(v["xi"])==2 and v["st"])
    print(f"Tactics: {done} games read, {len(keep)} kept, {full} with both elevens and statistics, {sum(1 for v in keep.values() if v.get('c'))} confirmed line-ups of coming games")

if __name__=="__main__":
    main()
