"""The Analyst's forecasts for the coming football games, from game data only (no price is read to
make them): home / draw / away, expected goals, over 2.5, both teams to score, the likeliest score,
each side's expected eleven and formation, and how the two sides play.

usage: predict.py [--days 8] [--out research/out/analyst.json] [--log research/out/analyst_log.json] [--reuse]

The daily run trains the models and saves them (research/analyst/models); --reuse loads them
instead, so the line-up checks through the day only read the newest line-ups and forecast again.

Before line-ups are out, a game is forecast with its expected elevens (the "players" model). Once
ESPN shows the confirmed elevens (tactics.py reads games starting within three hours), it is forecast
again with them (the "lineup" model) and the page shows who came in, who dropped out, and how the
chances moved. The log keeps each game's last forecast before kickoff, early and confirmed, and
scores it once played, beside the bookmakers' margin-free chances read from the board, so the page
can say whether the Analyst is beating the market."""
import datetime as dt,json,math,os,re,sys
import numpy as np
import lightgbm as lgb

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
import features as F
import evaluate as E
import history
import impact as I
sys.path.insert(0,os.path.join(HERE,".."))
import press

ROOT=os.path.join(HERE,"..")
OUT=os.path.join(ROOT,"out","analyst.json")
LOG=os.path.join(ROOT,"out","analyst_log.json")
BOARD=os.path.join(ROOT,"out","weekly.json")
GOALS={"objective":"poisson","learning_rate":0.03,"num_leaves":15,"min_data_in_leaf":60,"feature_fraction":0.8,"bagging_fraction":0.8,
       "bagging_freq":1,"lambda_l2":5.0,"verbose":-1,"seed":7}
KEEP_DAYS=120
INJURY_DAYS=14
KEY_SHARE=0.12
# A later headline naming the player with one of these says he is back.
RECOVER=re.compile(r"\b(?:back in training|returns?\b|return to|fit again|available again|rientr|recuper|ritrov|torna|vuelve|regresa|zuruck|comeback|retour|revient|terug|hersteld|dondu|geri don|volta)")
STYLE_KEYS=("press","poss","pass_acc","direct","cross","tempo","fouls","xg_for","xg_against")

def poisson(k,l): return math.exp(-l)*l**k/math.factorial(k)

def goals_markets(lh,la,top=10):
    """Over 2.5, both teams to score and the likeliest score from two independent Poisson counts."""
    grid=[[poisson(i,lh)*poisson(j,la) for j in range(top)] for i in range(top)]
    over=1-sum(grid[i][j] for i in range(3) for j in range(3) if i+j<=2)
    btts=(1-poisson(0,lh))*(1-poisson(0,la))
    i,j=max(((i,j) for i in range(top) for j in range(top)),key=lambda ij:grid[ij[0]][ij[1]])
    return {"over25":over,"btts":btts,"score":f"{i}-{j}","score_p":grid[i][j]}

def train(rows,cols):
    X=E.matrix(rows,cols)
    y=np.array([E.outcome(r[0]) for r in rows])
    res=lgb.train(E.PARAMS,lgb.Dataset(X,y),E.ROUNDS)
    hg=lgb.train(GOALS,lgb.Dataset(X,np.array([r[0]["hs"] for r in rows],dtype=float)),E.ROUNDS)
    ag=lgb.train(GOALS,lgb.Dataset(X,np.array([r[0]["as"] for r in rows],dtype=float)),E.ROUNDS)
    return cols,res,hg,ag

MODELS=os.path.join(HERE,"models")
EARLY,CONFIRMED="context","confirmed"   # evaluate.py's feature sets: before line-ups, and with them

def save(model,name,directory=MODELS):
    cols,*boosters=model
    os.makedirs(directory,exist_ok=True)
    for i,b in enumerate(boosters): b.save_model(os.path.join(directory,f"{name}_{i}.txt"))
    json.dump(cols,open(os.path.join(directory,f"{name}_cols.json"),"w"))

def load(name,directory=MODELS):
    if not os.path.exists(os.path.join(directory,"impact.json")): return None
    """A saved model, or None when there is none or it was trained on other columns than today's."""
    try:
        cols=json.load(open(os.path.join(directory,f"{name}_cols.json")))
        if cols!=E.SETS[name]: return None
        return (cols,*[lgb.Booster(model_file=os.path.join(directory,f"{name}_{i}.txt")) for i in range(3)])
    except (OSError,ValueError,lgb.basic.LightGBMError):
        return None

def forecast(model,f):
    cols,res,hg,ag=model
    x=np.array([[np.nan if f.get(c) is None else f[c] for c in cols]],dtype=float)
    p=[float(v) for v in res.predict(x)[0]]; lh=float(hg.predict(x)[0]); la=float(ag.predict(x)[0])
    return {"p":[round(v,4) for v in p],"goals":[round(lh,2),round(la,2)],**{k:(round(v,4) if isinstance(v,float) else v) for k,v in goals_markets(lh,la).items()}}

def tertiles(teams):
    """Each style measure's thirds across sides with 8+ games of statistics, for words like "presses hard"."""
    out={}
    for k in STYLE_KEYS:
        vals=sorted(t.s[k] for t in teams.values() if t.ns>=8 and t.s.get(k) is not None)
        if len(vals)>=30: out[k]=(vals[len(vals)//3],vals[2*len(vals)//3])
    return out

def style_of(t,cuts):
    """A side's style numbers and their third (0 low, 1 middle, 2 high) among all sides."""
    out={}
    for k in STYLE_KEYS:
        v=t.s.get(k)
        if v is None or k not in cuts: continue
        lo,hi=cuts[k]; out[k]=[round(v,3),0 if v<=lo else 2 if v>=hi else 1]
    return out

def surnames(meta,ids):
    """Folded surname -> player id, for surnames of four or more letters unique in the list."""
    keys={}
    for pid in ids:
        f=press.fold((meta.get(pid) or [""])[0]).split()
        if f and len(f[-1])>=4: keys.setdefault(f[-1],[]).append(pid)
    return {k:v[0] for k,v in keys.items() if len(v)==1}

def reported_out(team_name,ids,meta,log,now,common,played=None):
    """Players of a team named in an injury or ban headline in the last INJURY_DAYS days, unless a
    later headline naming him says he is back, or he has played for the team since (played: player
    id -> his last game's kickoff, started or come on): player id -> the headline. A surname many
    players share (common) counts only when the headline also names the club."""
    keys=surnames(meta,ids)
    if not keys: return {}
    rx=re.compile(r"(?<![\w-])("+"|".join(map(re.escape,sorted(keys,key=len,reverse=True)))+r")(?![\w-])")
    club=press.team_re(team_name)
    cut=(now-dt.timedelta(days=INJURY_DAYS)).strftime("%Y-%m-%dT%H:%MZ"); stamp=now.strftime("%Y-%m-%dT%H:%MZ")
    out={}
    for v in sorted(log.values(),key=lambda v:v["at"]):
        if not cut<=v["at"]<=stamp: continue
        t=press.fold(v["t"])
        named=[mm for mm in rx.finditer(t) if not (mm.group(1) in common and not club.search(v["t"]))]
        if not named: continue
        if RECOVER.search(t):
            for mm in named: out.pop(keys[mm.group(1)],None)
            continue
        hurt=[x.start() for k in ("injury","ban") for x in press.TAG_RE[k].finditer(t)]
        if not hurt: continue
        # Several players named: the injury is the one named nearest its word ("Malen misses a
        # penalty ... Wesley's injury" is Wesley's).
        mm=min(named,key=lambda mm:min(abs(mm.start()-h) for h in hurt))
        out[keys[mm.group(1)]]={"t":v["t"],"p":v["p"],"at":v["at"],"u":v["u"]}
    # A game played after the headline beats the headline: he was fit enough to play.
    return {p:x for p,x in out.items() if (played or {}).get(p,"")[:16]<=x["at"]}

KEY_IMPACT=0.12
ABSENT_GAMES=5

def key_players(team,ratings,meta,out,banned,expected,confirmed=False):
    """The usual eleven's most important players by impact (impact.py: chances made minus chances
    allowed with him on the pitch, goals a game above an average player; KEY_IMPACT or more, at most
    four), defenders and goalkeepers included, each with whether he is missing from the expected eleven (reported injured or banned, sent off, or
    dropped out of the recent line-ups), and whether he is a doubt (in it, but not started the last two).
    With confirmed set, expected is the confirmed eleven: a player in it is neither missing nor a doubt."""
    sh=F.share(team)
    usual=[p for p,_ in sorted(sh.items(),key=lambda kv:-kv[1])[:11]]
    # A regular of the last 25 games who has dropped out (a long injury) stays a key player, shown missing.
    starts={}
    for xi in team.long:
        for p in xi: starts[p]=starts.get(p,0)+1
    usual+=[p for p,n in starts.items() if n>=8 and p not in usual]
    imp={p:(ratings[p][0]-ratings[p][1]) for p in usual if p in ratings and ratings[p][2]>=10}
    recent=set().union(*list(team.xis)[-2:]) if team.xis else set()
    # Before line-ups, left out of the guessed eleven is not the same as out: only a player who has
    # started none of the last ABSENT_GAMES is counted missing; one in and out of them is a doubt.
    lately=set().union(*list(team.xis)[-ABSENT_GAMES:]) if team.xis else set()
    # Coming on as a substitute counts too: a player easing back from injury (Dybala off the bench) is fit.
    since=list(team.dates)[-ABSENT_GAMES] if len(team.dates)>=ABSENT_GAMES else ""
    played=lambda p:p in lately or (getattr(team,"played",{}).get(p,"")>=since and p in getattr(team,"played",{}))
    rows=[]
    ranked=[p for p in sorted(imp,key=lambda p:-imp[p]) if imp[p]>=KEY_IMPACT]
    # The four most important, and any other key player who is missing, at most six.
    gone=lambda p:p in out or p in banned or p not in expected
    for p in (ranked[:4]+[p for p in ranked[4:] if gone(p)])[:6]:
        why=("reported out: "+out[p]["t"][:90]+f" ({out[p]['p']})") if p in out else "sent off last game" if p in banned \
            else "not in the confirmed starting eleven (may come on)" if confirmed and p not in expected \
            else f"has not played any of the last {ABSENT_GAMES} games" if not confirmed and p not in expected and not played(p) else None
        doubt=None if why or confirmed else ("came on as a substitute lately, so may not start" if p not in lately else "in and out of the recent line-ups, so may not start") if p not in expected else "has not started the last two games" if p not in recent else None
        rows.append({"name":(meta.get(p) or ["?"])[0],"impact":round(imp[p],3),"missing":why,"doubt":doubt})
    return rows

START={}   # player id -> (position, formation place) at his latest start; filled by main()

def names(players_meta,ids,order=False):
    """[name, position] per player: the position he last started in (not "SUB" from a bench game);
    with order, goalkeeper first and on through the formation."""
    if order: ids=sorted(ids,key=lambda p:START.get(p,("",99))[1] or 99)
    return [[(players_meta.get(p) or ["?"])[0],START.get(p,((players_meta.get(p) or ["",""])[1],0))[0]] for p in ids]

def market_of(board_game):
    """The bookmakers' margin-free home / draw / away from the board's winner legs, for the scoreboard only."""
    if not board_game: return None
    f={l["s"]:l["f"] for l in board_game.get("legs",[]) if l["m"]=="winner" and l.get("f")}
    if all(k in f for k in ("home","draw","away")):
        s=f["home"]+f["draw"]+f["away"]; return [round(f["home"]/s,4),round(f["draw"]/s,4),round(f["away"]/s,4)]
    return None

def settle(log,results):
    for gid,e in log.items():
        r=results.get(gid)
        if r and "result" not in e: e["result"]=r

def scoreboard(log):
    """Settled games: the Analyst's log loss and hit rate (confirmed forecast where there was one,
    else the early one), and the bookmakers' on the games they priced."""
    done=[e for e in log.values() if "result" in e]
    def ll(p,y): return -math.log(max(p[y],1e-12))
    rows={}
    for name,get in (("analyst",lambda e:(e.get("confirmed") or e["early"])["p"]),("analyst_early",lambda e:e["early"]["p"]),("bookmakers",lambda e:e.get("market"))):
        xs=[(get(e),e["result"]) for e in done if get(e)]
        if xs: rows[name]={"games":len(xs),"log_loss":round(sum(ll(p,y) for p,y in xs)/len(xs),4),"hit_rate":round(sum(int(np.argmax(p))==y for p,y in xs)/len(xs),4)}
    both=[e for e in done if e.get("market")]
    if both:
        rows["head_to_head"]={"games":len(both),
            "analyst":round(sum(ll((e.get("confirmed") or e["early"])["p"],e["result"]) for e in both)/len(both),4),
            "bookmakers":round(sum(ll(e["market"],e["result"]) for e in both)/len(both),4)}
    return rows

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    days=float(arg("--days","8")); out_path=arg("--out",OUT); log_path=arg("--log",LOG)
    now=dt.datetime.now(dt.timezone.utc); stamp=now.strftime("%Y-%m-%dT%H:%MZ"); until=(now+dt.timedelta(days=days)).strftime("%Y-%m-%dT%H:%MZ")
    matches=history.matches_all(json.load(open(os.path.join(ROOT,"engine","matches.json"))))
    tactics=json.load(open(os.path.join(HERE,"tactics.json")))
    meta=json.load(open(os.path.join(HERE,"players.json"))) if os.path.exists(os.path.join(HERE,"players.json")) else {}
    board={g["id"]:g for g in (json.load(open(BOARD)).get("board") or {}).get("games",[])} if os.path.exists(BOARD) else {}
    for m in sorted(matches,key=lambda m:m["date"]):
        for side in (tactics.get(m["id"]) or {}).get("xi",{}).values():
            for pid,pos,place in side: START[pid]=(pos,place)
    state={}
    rows=[(m,F.row(h,a),h,a) for m,h,a in F.walk(matches,tactics,state) if h["n"]>=5 and a["n"]>=5]
    reuse="--reuse" in sys.argv
    early=load(EARLY) if reuse else None
    confirmed=load(CONFIRMED) if reuse else None
    ratings_path=os.path.join(MODELS,"impact.json")
    if early is None or confirmed is None:
        E.add_impact(rows,matches,tactics)
        early=train(rows,E.SETS[EARLY]); save(early,EARLY)
        confirmed=train(rows,E.SETS[CONFIRMED]); save(confirmed,CONFIRMED)
        ratings=I.fit(matches,tactics,stamp)
        json.dump(ratings,open(ratings_path,"w"),separators=(",",":"))
    else:
        ratings=json.load(open(ratings_path)) if os.path.exists(ratings_path) else I.fit(matches,tactics,stamp)
    teams,players=state["teams"],state["players"]; cuts=tertiles(teams)
    coming=sorted((m for m in matches if m.get("hs") is None and stamp<m["date"][:16]<=until),key=lambda m:m["date"])
    log=json.load(open(log_path)) if os.path.exists(log_path) else {}
    press_log=press.load_log()
    counts={}
    for v in meta.values():
        f=press.fold(v[0]).split()
        if f: counts[f[-1]]=counts.get(f[-1],0)+1
    common={k for k,n in counts.items() if n>=3}
    games={}
    for m in coming:
        H,A=teams.get(m["hid"]),teams.get(m["aid"])
        if not H or not A or H.n<5 or A.n<5: continue
        sent={v:set(t.banned) for v,t in (("home",H),("away",A))}
        out={v:reported_out(m[v],{p for xi in t.xis for p in xi},meta,press_log,now,common,t.played) for v,t in (("home",H),("away",A))}
        # A player in this game's confirmed eleven is not out, whatever the papers said.
        t=tactics.get(m["id"]) or {}
        if t.get("c"):
            for v in ("home","away"):
                for p in (t.get("xi") or {}).get(v,[]): out[v].pop(p[0],None)
        # Reported injuries and bans leave the expected eleven like a red card does, for this forecast only.
        H.banned=sent["home"]|set(out["home"]); A.banned=sent["away"]|set(out["away"])
        h=F.snapshot(H,m["date"],players); a=F.snapshot(A,m["date"],players)
        ct=F.comp_type(m["league"]); table=state["tables"].get((m["league"],m.get("season")))
        for snap,tid in ((h,m["hid"]),(a,m["aid"])):
            snap["comp"]=ct; snap["league_home"]=state["home_edge"].get(m["league"],0.6)
            snap["table"]=table.context(tid) if ct==0 and table else None
            at,de=I.side_strength(ratings,snap["pred_xi"]); snap["imp_att"]=at; snap["imp_def"]=de; snap["imp"]=at-de
        pred={v:F.predicted(t) for v,t in (("home",H),("away",A))}
        keys={v:key_players(t,ratings,meta,out[v],sent[v],set(pred[v][0])) for v,t in (("home",H),("away",A))}
        g={"id":m["id"],"league":m["league"],"kickoff":m["date"],"home":m["home"],"away":m["away"],
           "early":forecast(early,F.row(h,a)),
           "xi":{v:{"formation":pred[v][1],"players":names(meta,pred[v][0],order=True),"out":names(meta,sorted(sent[v])),
                    "injured":[{"name":(meta.get(p) or ["?"])[0],**x} for p,x in out[v].items()],"key":keys[v]} for v in ("home","away")},
           "style":{"home":style_of(H,cuts),"away":style_of(A,cuts)},"market":market_of(board.get(m["id"]))}
        t=tactics.get(m["id"]) or {}
        if t.get("c") and len(t.get("xi") or {})==2:
            for snap,team,v in ((h,H,"home"),(a,A,"away")):
                xi=[p[0] for p in t["xi"][v]]
                snap["xi_regulars"]=F.regulars(team,xi); snap["xi_att"]=F.xi_threat(players,xi)
                xa,xd=I.side_strength(ratings,xi); snap["xi_imp"]=xa-xd; snap["imp_drop"]=(xa-xd)-snap["imp"]
                exp=set(pred[v][0])
                # The real eleven replaces the guess: who is missing is redone from it.
                g["xi"][v]["key"]=key_players(team,ratings,meta,out[v],sent[v],set(xi),confirmed=True)
                g["xi"][v]["confirmed"]={"formation":(t.get("f") or {}).get(v),"players":[[(meta.get(p[0]) or ["?"])[0],p[1]] for p in sorted(t["xi"][v],key=lambda p:p[2] or 99)],
                                          "in":names(meta,[p for p in xi if p not in exp]),"dropped":names(meta,[p for p in pred[v][0] if p not in set(xi)])}
            g["confirmed"]=forecast(confirmed,F.row(h,a))
        H.banned,A.banned=sent["home"],sent["away"]
        games[m["id"]]=g
        e=log.setdefault(m["id"],{"kickoff":m["date"],"league":m["league"],"home":m["home"],"away":m["away"]})
        e["early"]={k:g["early"][k] for k in ("p","goals","over25","btts")}
        if "confirmed" in g: e["confirmed"]={k:g["confirmed"][k] for k in ("p","goals","over25","btts")}
        if g["market"]: e["market"]=g["market"]
    results={m["id"]:E.outcome(m) for m in matches if m.get("hs") is not None}
    settle(log,results)
    cut=(now-dt.timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%MZ")
    log={k:v for k,v in log.items() if v["kickoff"]>=cut}
    json.dump(log,open(log_path,"w"))
    ev=json.load(open(os.path.join(HERE,"evaluation.json"))) if os.path.exists(os.path.join(HERE,"evaluation.json")) else None
    json.dump({"built":stamp,"games":games,"record":scoreboard(log),"tested":ev and ev.get("priced_games")},open(out_path,"w"),ensure_ascii=False)
    print(f"Analyst: {len(games)} coming games forecast, {sum('confirmed' in g for g in games.values())} with confirmed line-ups; {len(log)} in the log")

if __name__=="__main__":
    main()
