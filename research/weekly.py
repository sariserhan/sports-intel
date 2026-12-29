"""The weekly picks page: every priced market of every game in the window, the checks each leg
passed or failed, and per sport and across all of them the single, double and treble with the
highest expected return, shown only when it returns at least 1 per 1 staked, and as an option
the 10x and long slips (slip.py).

usage: weekly.py [FROM TO] [--out PATH] [--target 10]   (default: today and the next 6 days, UTC)

Decision rules, in order, for a leg to go on a slip:
  1. Its game is priced and has not started.
  2. Its market has enough settled legs in calibrate.py's history, and legs of its chance in that
     market did not win significantly less often than priced (markets.Calibration).
  3. It passes the hold-backs of the side it backs (form, runs, key players; see the pick
     builders; in football also fan unrest, a coach under threat or a crisis in its own papers,
     press.holds, the owner's rule of 5 Dec 2026, untested). A total backs neither side; in American sports it waits when a key player of
     either side is out.
  4. Its calibrated chance is at least MIN_LEG and its price at least MIN_PRICE: a leg at 1.01
     cuts the slip's chance by about as much as it adds to the payout, so it is filler.
  5. Daily (Eastern) and weekly recommendations require SURE_MIN per leg, except
     the optional 10x and long slips which require LONG_MIN.
     Exclude unreliable winner leagues. The 1.5x/2x/3x tiers also require MIN_TARGET_CHANCE
     for the combination. The broader game list and manual builder keep their own filters.
  6. One leg per game, at most CAP_MIX legs per competition on the mixed slips.
The chance shown is the bookmakers' margin-free chance moved toward what history shows for
legs of that sport, market and size (markets.Calibration.adjust)."""
import json,os,sys,datetime as dt
ROOT=os.path.dirname(os.path.abspath(__file__))
sys.path[:0]=[ROOT,os.path.join(ROOT,"engine"),os.path.join(ROOT,"multi")]
from markets import cal_market,legs as market_legs
from calibrate import load as load_calibration
from explain import explain
import slip
import review
import press
import rules
# Rules the owner approved from the loss review (losses.py, rules.json). None until one is approved.
APPROVED=rules.approved()

MIN_LEG=0.60; MIN_PRICE=1.05; CAP_MIX=4; CAP_SPORT=8; LIST_FLOOR=0.55
TABS=[("mix","All sports",None),("soccer","Football",{"soccer"}),("basketball","Basketball",{"basketball"}),
      ("hockey","Hockey",{"hockey"}),("football","American football",{"football"}),("baseball","Baseball",{"baseball"})]
NAMES={"winner":"Winner","double_chance":"Double chance","handicap":"Handicap","total":"Total",
       "double_chance_est":"Double chance (estimated)","btts_est":"Both teams to score (estimated)","total_est":"Total (estimated)"}
GAME_KEYS=("id","sport","competition","kind","kickoff","home","away","form","rank","key_out","key_players","rest_days","can_go_to_extra_time","tech")

def load_reliability(path=os.path.join(ROOT,"reliability.json")):
    """research/reliability.py's tests, or None before the first run."""
    return json.load(open(path)) if os.path.exists(path) else None

def league_record(rel,leg):
    """How the leg's league's 70%+ favourites did against their price, from research/reliability.py."""
    v=((rel or {}).get("leagues") or {}).get(f"{leg['sport']}/{leg['competition']}",{}).get("sure") or {}
    return {k:v[k] for k in ("n","priced","won","verdict")} if v.get("n") else None

GROUP_NAMES={("meetings","won_none"):"{who} favourites that won none of their last 3-4 meetings",("meetings","won_all"):"{who} favourites that won all of their last 3-4 meetings",
             ("meetings","others"):"{who} favourites that won some of their last 3-4 meetings",("similar","better"):"{who} favourites whose record against similar sides beats their price by 10+ points",
             ("similar","close"):"{who} favourites whose record against similar sides is near their price",("similar","worse"):"{who} favourites whose record against similar sides is 10+ points under their price"}

def tested(rel):
    """What research/reliability.py found about the page's history lines, for the page to say."""
    if not rel: return None
    groups=[(name,sport,g,v) for name in ("meetings","similar") for sport,gs in rel[name].items() for g,v in gs.items() if v.get("n")]
    return {"built":rel["built"][:10],
            "meetings":sum(v["n"] for n,_,_,v in groups if n=="meetings"),"similar":sum(v["n"] for n,_,_,v in groups if n=="similar"),
            "flagged":[f"{GROUP_NAMES[n,g].format(who='football' if s=='soccer' else 'American')}: won {v['won']:.0%} of {v['n']}, priced {v['priced']:.0%}" for n,s,g,v in groups if v.get("verdict") in ("more","less")],
            "leagues_less":sorted(k for k,v in rel["leagues"].items() if v["sure"].get("verdict")=="less"),
            "leagues_more":sorted(k for k,v in rel["leagues"].items() if v["sure"].get("verdict")=="more")}

def arg(name,default,cast=str): return cast(sys.argv[sys.argv.index(name)+1]) if name in sys.argv else default

def games(start,end):
    """Every priced game from both pick builders, with its unpriced count per sport."""
    import picks as football
    import us_picks
    f=football.build(start,end); u=us_picks.build(start,end)
    unpriced={}
    for x in f["unpriced"]+u["unpriced"]: unpriced[x["sport"]]=unpriced.get(x["sport"],0)+1
    return f["priced_games"]+u["priced_games"],unpriced

def press_holds(priced,log=None,now=None):
    """Adds local-press hold-backs to football sides (press.holds). Returns how many sides it held."""
    found=press.holds(priced,press.load_log() if log is None else log,now or dt.datetime.now(dt.timezone.utc))
    n=0
    for g in priced:
        for side,why in found.get(g["id"],{}).items():
            g["hold"][side].append(why); n+=1
    return n

def legs_of(g,cal,verdicts):
    out=[]
    for l in market_legs(g["sport"],g["prices"],g["home"],g["away"],winner=g["winner"]):
        backs=l["side"] if l["side"] in ("home","away") else "total"
        cm=cal_market(l)
        v=verdicts.get((g["sport"],cm)) or {"usable":False,"why":"never tested"}
        refused=cal.refuses(g["sport"],cm,l["chance"])
        if refused: v={"usable":False,"why":refused}
        c=cal.adjust(g["sport"],cm,l["chance"])
        # A rule the owner approved from the loss review holds the leg like a failed market check.
        ruled=rules.held_by({"sport":g["sport"],"market":l["market"],"competition":g["competition"]},c,APPROVED)
        if ruled: v={"usable":False,"why":ruled}
        out.append({"id":g["id"],"sport":g["sport"],"competition":g["competition"],"kickoff":g["kickoff"],"home":g["home"],"away":g["away"],
                    "market":l["market"],"side":l["side"],"line":l["line"],"pick":l["label"],"price":round(l["price"],2),
                    "priced_chance":round(l["chance"],4),"chance":round(c,4),"held_because":g["hold"][backs],
                    "market_usable":v["usable"],"market_note":v.get("why")}|({"estimated":True} if l.get("est") else {}))
    return out

def board(priced,every,cal):
    """Every priced game with every leg, for the Build a slip tab, where a reader picks any leg and
    the page scores the slip. Keys are short because every leg of the week is kept: m market,
    s side, l line, t label, p price, f the price's chance without margin, c the chance the engine
    uses, u whether its market passed calibration, n why not, e an estimated price (markets.estimated),
    which the page offers but never puts on the engine's slip. Hold-backs are per side of the game.
    key_players (American sports) lets the page's live check tell a new key absence from a squad one."""
    by={}
    for l in every: by.setdefault(l["id"],[]).append(l)
    out=[]
    for g in sorted(priced,key=lambda g:(g["kickoff"],g["competition"])):
        legs=[{"m":l["market"],"s":l["side"],"l":l["line"],"t":l["pick"],"p":l["price"],"f":l["priced_chance"],"c":l["chance"],"u":l["market_usable"]}
              |({"n":l["market_note"]} if l["market_note"] and not l["market_usable"] else {})|({"e":1} if l.get("estimated") else {}) for l in by.get(g["id"],[])]
        if not legs: continue
        opening=(g.get("prices") or {}).get("open") or {}
        out.append({k:g.get(k) for k in GAME_KEYS if g.get(k) is not None}|{"hold":g["hold"],"open":{k:round(v,2) for k,v in opening.items() if v},"legs":legs})
    history={f"{s}/{m}":[{"from":r["from"],"to":r["to"],"n":r["n"],"priced":round(r["priced"],4),"won":round(r["won"],4)} for r in cal.table(s,m)]
             for s,m in sorted({(s,m) for s,m,_ in cal.cells})}
    return {"games":out,"history":history}

def resting(start,end,on_board,matches=None,recent_days=120):
    """Football leagues the collector reads that have no game on the board this week, with their
    last game before the window and their next one after it (None when ESPN lists none yet), for
    the Build a slip tab, so a league on a winter break or between seasons is not taken for a gap.
    Leagues that last played more than recent_days before the window are left out (no season on ESPN)."""
    from collect import LEAGUES,OTHER_LEAGUES
    if matches is None:
        path=os.path.join(ROOT,"engine","matches.json")
        if not os.path.exists(path): return []
        matches=json.load(open(path))
    leagues=LEAGUES+OTHER_LEAGUES; dates={}
    for m in matches:
        if m["league"] in leagues: dates.setdefault(m["league"],[]).append(m["date"][:10])
    since=(dt.date.fromisoformat(start)-dt.timedelta(days=recent_days)).isoformat()
    out=[]
    for lg in leagues:
        ds=dates.get(lg,[])
        if lg in on_board or any(start<=d<=end for d in ds): continue
        last=max((d for d in ds if d<start),default=None)
        if not last or last<since: continue
        out.append({"competition":lg,"last":last,"next":min((d for d in ds if d>end),default=None)})
    return out

def attach_opening(legs,now,directory=review.ARCHIVE):
    """Compare identical markets and lines with the first archived quote in
    the seven-day fixture horizon. Do not change the frozen archive."""
    pending={review.key(l):l for l in legs if dt.datetime.fromisoformat(l["kickoff"].replace("Z","+00:00"))>now}
    for offset in range(6,-1,-1):
        if not pending: break
        day=(now.date()-dt.timedelta(days=offset)).isoformat()
        path=os.path.join(directory,day+".json")
        if not os.path.exists(path): continue
        with open(path) as f: archive=json.load(f)
        if dt.datetime.fromisoformat(archive["built"])>now: continue
        for old in archive["legs"]:
            leg=pending.pop(review.key(old),None)
            if leg is not None:
                leg["opening"]={"chance":old["chance"],"day":day}

def build(start,end,target=10.0):
    cal=load_calibration()
    verdicts={(s,m):cal.verdict(s,m) for s,m,_ in cal.cells}
    priced,unpriced=games(start,end)
    press_holds(priced)
    board_legs=[l for g in priced for l in legs_of(g,cal,verdicts)]
    # Estimated bets are only offered on the Build a slip board: the slips and the list use real prices.
    every=[l for l in board_legs if not l.get("estimated")]
    ok=lambda l:l["market_usable"] and not l["held_because"] and l["chance"]>=MIN_LEG and l["price"]>=MIN_PRICE
    candidates=[l for l in every if ok(l)]
    by_game={g["id"]:g for g in priced}
    def why(l):
        # Explanations go on the legs a reader can open: every slip candidate and each game's
        # best leg. Dashboard pages are kept, so the rest are left out to keep each page small.
        if "why" not in l: l["why"]=explain(l,by_game[l["id"]],cal)
        return l
    for l in candidates: why(l)
    # Each game's last meetings (matchup.py: date, home side hosted, home goals, away goals),
    # shown under the game on the Picks tab.
    met={g["id"]:(g.get("tech") or {}).get("h2h") for g in priced}
    sim={g["id"]:(g.get("tech") or {}).get("sim") for g in priced}
    rel=load_reliability()
    # A league whose 70%+ favourites won significantly less often than priced, in both halves of
    # the games tested, is left off the Surest winners (research/reliability.py).
    unsure=lambda l:(league_record(rel,l) or {}).get("verdict")=="less"
    history=lambda i:({"h2h":met[i]} if met.get(i) else {})|({"sim":sim[i]} if sim.get(i) else {})
    tabs={}
    now=dt.datetime.now(dt.timezone.utc)
    attach_opening(every,now)
    for key,title,sports in TABS:
        mine=[g for g in priced if sports is None or g["sport"] in sports]
        if key!="mix" and not mine and not unpriced.get(key): continue
        cands=[l for l in candidates if sports is None or l["sport"] in sports]
        rows=[]
        for g in sorted(mine,key=lambda g:g["kickoff"]):
            gl=[l for l in every if l["id"]==g["id"] and l["chance"]>=LIST_FLOOR]
            if not gl: continue
            rows.append({k:g.get(k) for k in GAME_KEYS if k not in ("rest_days","key_players","tech")}
                        |history(g["id"])
                        |{"legs":(lambda ls:[why(ls[0])]+ls[1:])(sorted(gl,key=lambda l:-l["chance"]))})
        cap=CAP_MIX if key=="mix" else CAP_SPORT
        def recommendations(pool,weekly=False):
            qualified=[l for l in pool if not (l["market"]=="winner" and unsure(l))]
            sure=slip.sure(qualified,cap)
            sure["left_out"]=sorted({l["competition"] for l in pool if unsure(l) and l["market"]=="winner" and l["chance"]>=slip.SURE_MIN})
            sure["legs"]=[l|history(l["id"])|({"league":r} if (r:=league_record(rel,l)) else {}) for l in sure["legs"]]
            offers=slip.recommended_slips(qualified,cap,target)
            if weekly and (special:=slip.millionaire_picks(qualified,cap)):
                offers["millionaire"]=special
            return {"slips":offers,"sure":sure,
                    "eligible_games":len({l["id"] for l in qualified if l["chance"]>=slip.SURE_MIN})}
        # Filter before ranking: tomorrow's favourites must not take today's competition slots.
        upcoming=[l for l in cands if dt.datetime.fromisoformat(l["kickoff"].replace("Z","+00:00"))>now]
        tabs[key]={"title":title,"games":len(mine),"unpriced":sum(v for s,v in unpriced.items() if sports is None or s in sports),
                   "candidates":len(cands),**recommendations(upcoming,weekly=True),"daily":recommendations(slip.daily_legs(upcoming,start,now)),"rows":rows}
    return {"built":dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),"window":[start,end],"target":target,
            "rules":{"min_leg":MIN_LEG,"min_price":MIN_PRICE,"cap_mix":CAP_MIX,"cap_sport":CAP_SPORT,"max_legs":slip.MAX_LEGS,"long_share":slip.LONG_SHARE,"best_legs":slip.BEST_LEGS,"min_target_chance":slip.MIN_TARGET_CHANCE,"long_min":slip.LONG_MIN,"sure_min":slip.SURE_MIN,"min_return":slip.MIN_RETURN},
            "markets":{f"{s}/{m}":{"name":NAMES.get(m,m),**v} for (s,m),v in sorted(verdicts.items())},"tabs":tabs,"tested":tested(rel),
            "board":(b:=board(priced,board_legs,cal))|{"resting":resting(start,end,{g["competition"] for g in b["games"]})}}

def main():
    today=dt.datetime.now(dt.timezone.utc).date()
    dates=[a for a in sys.argv[1:3] if not a.startswith("--")]
    start,end=(dates[0],dates[1]) if len(dates)==2 else (today.isoformat(),(today+dt.timedelta(days=6)).isoformat())
    out=build(start,end,arg("--target",10.0,float))
    path=arg("--out",None)
    text=json.dumps(out,indent=1,ensure_ascii=False)
    if path: open(path,"w").write(text)
    else: print(text)

if __name__=="__main__": main()
