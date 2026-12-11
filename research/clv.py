"""Closing line value: did the price we took beat the bookmaker's closing price?

usage: clv.py [--no-fetch] [--bets-json FILE]

--bets-json writes only your bets, scored, for the dashboard's My bets tab (the daily run does this
after `pnpm intel bets:export`); it reads closing prices for those games alone.

Your bets first: `pnpm intel bets:export` writes the bets saved from the Build a slip tab (each leg
at the price typed from BetMGM, beside the DraftKings price the page had) to out/placed.json, and
each is scored the same way against DraftKings' close.

Closing prices are accurate enough that beating them is the fastest honest test of an edge: a few
hundred bets show it, where profit alone needs thousands. A bet's closing line value (CLV) is

    price taken x closing chance - 1

where the closing chance is DraftKings' closing price without the margin (power method, as the
engine does). Positive means the bet was worth more than the market thought at kickoff.

Two parts:

1. Archived picks (research/picks/*.json): each leg at the price the daily job archived, against
   the closing price ESPN shows for the finished game (its main price after the game is the close,
   with the opening price beside it). A leg archived on several days counts once, at its first
   archived price, because that is when it could first be bet. One summary call per game, for
   games that have kicked off; the results come from the same call. A leg whose line moved by the
   close has no closing price for its line and is counted apart.

2. History (the collectors' caches): every winner side of every finished game with both DraftKings'
   opening and closing money lines, bet at the opening price. This asks whether any group of bets
   chosen before the market settles (favourites, the picks' 60% rule, a sport) beats the close.
   The caches hold opening prices for the money line only, so the other markets are not here.

Limits: DraftKings is not the sharpest book, so its close is a fair but not a perfect yardstick
(Pinnacle's is the usual one, and is not free). The opening time is DraftKings', often days before.
Nothing here is a model test: the engine's chances are the bookmakers' own unless a factor earns
its place (engine/README.md), so this measures when we take a price and which prices we take."""
import json,os,sys,glob,math,datetime as dt,concurrent.futures as cf
from collections import defaultdict
HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,os.path.join(HERE,"engine")); sys.path.insert(0,os.path.join(HERE,"multi"))
from collect import get,_prices as soccer_prices
from us_games import prices as us_prices
from markets import legs as legs_of,settle,fair_three,fair_pair

SOCCER="https://site.web.api.espn.com/apis/site/v2/sports/soccer"
SITE="https://site.api.espn.com/apis/site/v2/sports"
CACHE=os.path.join(HERE,"out","clv_close.json")
PLACED=os.path.join(HERE,"out","placed.json")
BOOKS={"betmgm":"BetMGM","kalshi":"Kalshi","polymarket":"Polymarket","draftkings":"DraftKings","other":"Other"}

def placed():
    """Saved bets (pnpm intel bets:export), each leg shaped like an archived one, at the price typed."""
    if not os.path.exists(PLACED): return []
    out=[]
    for b in json.load(open(PLACED)):
        # A leg is scored at what it pays per $1 after any exchange fee (net), not its headline price.
        out.append({**b,"legs":[{**l,"price":l.get("net") or l["price"],"competition":l["league"],"book":b["book"],"bet":b["id"],
                                 "dk_price":(l.get("dk") or {}).get("price")} for l in b["legs"]]})
    return out

def your_bets(bets,close):
    """The report's first part: your legs against the close and against DraftKings at the time, then each slip."""
    legs=[l for b in bets for l in b["legs"]]
    scored=[{**l,**score(l,close.get(l["id"]))} for l in legs]
    priced=[r for r in scored if "clv" in r]
    rep=["## Your bets","",f"{len(bets)} saved bet{'s' if len(bets)!=1 else ''}, {len(legs)} legs; {len(priced)} finished with a closing price on their line.",""]
    if priced:
        rep+=table(priced,lambda r:f"{BOOKS.get(r['book'],r['book'])} {r['sport']} {r['market']}","Book, sport and market")+[""]
    vs=[l for l in legs if l.get("dk_price")]
    if vs:
        more=sum(l["price"]>l["dk_price"]+0.005 for l in vs); less=sum(l["price"]<l["dk_price"]-0.005 for l in vs)
        gain=sum(l["price"]/l["dk_price"]-1 for l in vs)/len(vs)
        rep+=[f"Against DraftKings at the time: your price was better on {more} of {len(vs)} legs, worse on {less}; "
              f"on average it paid {gain:+.1%} more.",""]
    rows=[]
    for b in bets:
        ss=[{**l,**score(l,close.get(l["id"]))} for l in b["legs"]]
        if not all("clv" in r for r in ss): continue
        pays=b.get("slip_price") or math.prod(l["price"] for l in b["legs"])
        q=math.prod(r["close_chance"] for r in ss)
        won=None if any(r["won"] is None for r in ss) else int(all(r["won"] for r in ss))
        rows.append(f"| {b['id']} | {b['placed_at'][:10]} | {len(ss)} | {pays:.2f} | {q:.1%} | {pays*q-1:+.1%} | {'' if won is None else 'won' if won else 'lost'} |")
    if rows:
        rep+=["| Bet | Placed | Legs | Pays | Chance at the close | CLV | Result |","|---|---|---|---|---|---|---|",*rows,""]
    return rep

def archived():
    """Every archived leg once, at its first archived price, with the archive it came from."""
    out={}
    for f in sorted(glob.glob(os.path.join(HERE,"picks","*.json"))):
        day=os.path.basename(f)[:-5]
        for l in json.load(open(f))["legs"]:
            k=(l["id"],l["market"],l["side"],l["line"])
            if k not in out: out[k]={**l,"archived":day}
    return list(out.values())

def url(l):
    if l["sport"]=="soccer": return f"{SOCCER}/{l['competition']}/summary?event={l['id']}"
    return f"{SITE}/{l['sport']}/{l['competition']}/summary?event={l['id']}"

def closing(s,sport):
    """(closing prices, home score, away score, finish) from a finished game's summary, or None."""
    comp=(((s or {}).get("header") or {}).get("competitions") or [{}])[0]
    st=(comp.get("status") or {}).get("type") or {}
    if st.get("state")!="post": return None
    side={c.get("homeAway"):c for c in comp.get("competitors",[])}
    try: hs,as_=int(float(side["home"]["score"])),int(float(side["away"]["score"]))
    except (KeyError,TypeError,ValueError): return None
    return {"o":soccer_prices(s) if sport=="soccer" else us_prices(s),"hs":hs,"as":as_,"finish":st.get("shortDetail")}

def fetch(games,refresh):
    """Closing prices and results by game id, cached in out/clv_close.json once a game is final."""
    cache=json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    if refresh:
        now=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        due=[g for g in games if g["id"] not in cache and g["kickoff"]<now]
        with cf.ThreadPoolExecutor(6) as ex:
            for g,s in zip(due,ex.map(lambda g:get(url(g)),due)):
                c=closing(s,g["sport"])
                if c: cache[g["id"]]=c
        os.makedirs(os.path.dirname(CACHE),exist_ok=True); json.dump(cache,open(CACHE,"w"))
    return cache

def score(l,c):
    """The leg against the close: clv, closing price and chance, result; or why it has none."""
    if not c or not c["o"]: return {"why":"no closing price"}
    close=[x for x in legs_of(l["sport"],c["o"],l["home"],l["away"]) if not x.get("est")]
    same=[x for x in close if (x["market"],x["side"])==(l["market"],l["side"])]
    hit=[x for x in same if x["line"]==l["line"]]
    won=settle(l,c["hs"],c["as"],c["finish"],l["sport"])
    if not hit:
        if same and l["line"] is not None:
            # A higher line is better for an over or a handicap side, worse for an under.
            better=(same[0]["line"]<l["line"]) if l["side"]!="under" else (same[0]["line"]>l["line"])
            return {"why":"line moved","line_better":better,"won":won}
        return {"why":"no closing price"}
    x=hit[0]
    return {"clv":l["price"]*x["chance"]-1,"close_price":x["price"],"close_chance":x["chance"],"won":won}

def table(rows,key,title):
    """Markdown rows: n, mean CLV, share beating the close, settled, won, expected at close, ROI."""
    g=defaultdict(list)
    for r in rows: g[key(r)].append(r)
    out=[f"| {title} | Legs | Mean CLV | At the close | Beat the close | Settled | Won | Expected at close | ROI at our price |","|---|---|---|---|---|---|---|---|---|"]
    for k in sorted(g,key=lambda k:(-len(g[k]),str(k))):
        out.append(line(str(k),g[k]))
    out.append(line("**All**",rows))
    return out

def line(name,rs):
    n=len(rs); clv=sum(r["clv"] for r in rs)/n
    beat=sum(r["clv"]>0 for r in rs)/n
    st=[r for r in rs if r["won"] is not None]
    won=sum(r["won"] for r in st); exp=sum(r["close_chance"] for r in st)
    roi=(sum(r["price"]*r["won"] for r in st)-len(st))/len(st) if st else None
    se=_se(rs)
    base=sum(r["close_price"]*r["close_chance"]-1 for r in rs)/n
    return f"| {name} | {n} | {clv:+.1%} ± {1.96*se:.1%} | {base:+.1%} | {beat:.0%} | {len(st)} | {won} | {exp:.1f} | {'' if roi is None else f'{roi:+.1%}'} |"

def _se(rs):
    n=len(rs)
    if n<2: return 0.0
    m=sum(r["clv"] for r in rs)/n
    return math.sqrt(sum((r["clv"]-m)**2 for r in rs)/(n-1)/n)

def band(c):
    for lo in (0.9,0.8,0.7,0.6,0.5):
        if c>=lo: return f"{lo:.0%}+"
    return "under 50%"

def history():
    """Winner sides bet at DraftKings' opening price, scored against its close and the result."""
    rows=[]
    for sport_of,games,odds in ((lambda g:"soccer","engine/matches.json","engine/odds.json"),
                                (lambda g:g["sport"],"multi/games.json","multi/odds.json")):
        gp,op=os.path.join(HERE,games),os.path.join(HERE,odds)
        if not (os.path.exists(gp) and os.path.exists(op)): continue
        cache=json.load(open(op))
        for g in json.load(open(gp)):
            o=cache.get(g["id"]); sport=sport_of(g)
            if not o or not g.get("done") or g.get("hs") is None: continue
            op_=o.get("open") or {}
            three=sport=="soccer" and o.get("D")
            sides=("H","D","A") if three else ("H","A")
            if any(not op_.get(k) or op_[k]<=1 or not o.get(k) for k in sides): continue
            if three: fo,fc=fair_three(op_),fair_three(o)
            else: fo,fc=fair_pair(op_["H"],op_["A"]),fair_pair(o["H"],o["A"])
            for i,k in enumerate(sides):
                side={"H":"home","D":"draw","A":"away"}[k]
                won=settle({"market":"winner","side":side},g["hs"],g["as"],g.get("finish"),sport)
                rows.append({"sport":sport,"league":g["league"],"season":g.get("season"),"date":g["date"][:10],
                             "price":op_[k],"close_price":o[k],"chance":fo[i],"close_chance":fc[i],"clv":op_[k]*fc[i]-1,"won":won,
                             "fav":fo[i]==max(fo),"side":side,"moved":fc[i]-fo[i]})
    return rows

def bets_data(bets,close):
    """Your bets for the My bets tab: each leg's state and CLV, each bet's result, totals per book."""
    out=[]; legs_all=[]
    for b in sorted(bets,key=lambda b:b["placed_at"],reverse=True):
        legs=[]
        for l in b["legs"]:
            c=close.get(l["id"]); r=score(l,c)
            # The result comes from the score even when there is no closing price to judge the price by.
            won=settle(l,c["hs"],c["as"],c["finish"],l["sport"]) if c else None
            state="pending" if not c else "void" if won is None else "won" if won else "lost"
            leg={k:l.get(k) for k in ("id","pick","home","away","league","sport","kickoff","shown","market","side","line")}
            leg|={"net":l["price"],"dk_price":l.get("dk_price"),"dk_chance":(l.get("dk") or {}).get("chance"),"state":state,
                  "clv":r.get("clv"),"close_price":r.get("close_price"),"close_chance":r.get("close_chance"),"line_moved":r.get("why")=="line moved",
                  "score":[c["hs"],c["as"]] if c else None,"won":won,
                  # What an exchange trade cost, when the spend was typed: contracts over the price after fee,
                  # which is the spend plus the fee paid (or the fee the rate gives, when none was typed).
                  "cost":round(l["spent"]/(float(l["shown"].rstrip("¢"))/100)/l["price"],4) if l.get("spent") else None}
            legs.append(leg); legs_all.append({**leg,"book":b["book"]})
        exchange=b["book"] in ("kalshi","polymarket")
        pays=None if exchange else (b.get("slip_price") or math.prod(l["net"] for l in legs))
        done=all(l["state"] in ("won","lost","void") for l in legs)
        result=None if not done else "lost" if any(l["state"]=="lost" for l in legs) else "won"
        slip_clv=None
        if pays and all(l["clv"] is not None for l in legs): slip_clv=pays*math.prod(l["close_chance"] for l in legs)-1
        out.append({"id":b["id"],"placed_at":b["placed_at"],"book":b["book"],"name":BOOKS.get(b["book"],b["book"]),"exchange":exchange,
                    "stake":b.get("stake"),"pays":pays,"shown":b.get("slip_american"),"legs":legs,"result":result,"clv":slip_clv,
                    "money":money(b,legs,pays,exchange,result,slip_clv)})
    def totals(ls):
        sc=[l for l in ls if l["clv"] is not None]; st=[l for l in ls if l["won"] is not None]
        return {"legs":len(ls),"scored":len(sc),"clv":(sum(l["clv"] for l in sc)/len(sc)) if sc else None,
                "beat":(sum(l["clv"]>0 for l in sc)/len(sc)) if sc else None,"settled":len(st),"won":sum(l["won"] for l in st),
                "expected":sum(l["close_chance"] for l in st if l["close_chance"] is not None),
                "vs_dk":(sum(l["net"]/l["dk_price"]-1 for l in ls if l["dk_price"])/max(1,sum(1 for l in ls if l["dk_price"])))}
    books={k:totals([l for l in legs_all if l["book"]==k]) for k in sorted({l["book"] for l in legs_all})}
    return {"built":dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),"bets":out,"books":books,
            "names":{k:BOOKS.get(k,k) for k in books},"all":totals(legs_all),"money":money_totals(out)}

def money(b,legs,pays,exchange,result,slip_clv):
    """Dollars on one bet: staked, returned once settled, and what the closing prices expected it to make.
    A bet with no stake (or a trade with no spend) typed has none. A void leg is refunded at an exchange;
    at a sportsbook it drops out of the slip, so the payout is divided by its price."""
    parts=[]
    if exchange:
        for l in legs:
            if l["cost"] is None: continue
            got=None if l["state"]=="pending" else l["cost"]*l["net"] if l["state"]=="won" else l["cost"] if l["state"]=="void" else 0.0
            parts.append((l["cost"],got,l["cost"]*l["clv"] if l["clv"] is not None else None))
    elif b.get("stake"):
        st=b["stake"]; voids=math.prod(l["net"] for l in legs if l["state"]=="void")
        got=None if result is None else st*pays/voids if result=="won" else 0.0
        parts.append((st,got,st*slip_clv if slip_clv is not None else None))
    if not parts: return None
    done=[p for p in parts if p[1] is not None]
    return {"staked":round(sum(p[0] for p in parts),2),"settled":round(sum(p[0] for p in done),2),"returned":round(sum(p[1] for p in done),2) if done else None,
            "open":round(sum(p[0] for p in parts if p[1] is None),2),
            "expected":round(sum(p[2] for p in parts if p[2] is not None),2) if any(p[2] is not None for p in parts) else None}

def money_totals(bets):
    """Across bets with money typed: staked, settled, profit so far, and the running balance by bet, oldest first."""
    ms=[(b,b["money"]) for b in sorted(bets,key=lambda b:b["placed_at"]) if b["money"]]
    if not ms: return None
    run=0.0; path=[]
    for b,m in ms:
        if m["returned"] is None: continue
        run+=m["returned"]-m["settled"]; path.append({"at":b["placed_at"],"id":b["id"],"name":b["name"],"profit":round(m["returned"]-m["settled"],2),"balance":round(run,2)})
    exp=[m["expected"] for _,m in ms if m["expected"] is not None]
    return {"bets":len(ms),"staked":round(sum(m["staked"] for _,m in ms),2),"settled":round(sum(m["settled"] for _,m in ms),2),
            "profit":round(run,2),"open":round(sum(m["open"] for _,m in ms),2),"expected":round(sum(exp),2) if exp else None,"path":path}

def main():
    if "--bets-json" in sys.argv:
        dest=sys.argv[sys.argv.index("--bets-json")+1]
        bets=placed()
        close=fetch(list({l["id"]:l for b in bets for l in b["legs"]}.values()),"--no-fetch" not in sys.argv)
        os.makedirs(os.path.dirname(os.path.abspath(dest)),exist_ok=True)
        json.dump(bets_data(bets,close),open(dest,"w"))
        print(f"{len(bets)} bets written to {dest}"); return
    refresh="--no-fetch" not in sys.argv
    legs=archived(); bets=placed()
    games=list({l["id"]:l for l in legs+[x for b in bets for x in b["legs"]]}.values())
    close=fetch(games,refresh)
    scored=[{**l,**score(l,close.get(l["id"]))} for l in legs]
    priced=[r for r in scored if "clv" in r]
    moved=[r for r in scored if r.get("why")=="line moved"]
    waiting=[r for r in scored if r["id"] not in close]
    rep=["# Closing line value",f"Built {dt.datetime.now(dt.timezone.utc):%Y-%m-%d %H:%M} UTC by `research/clv.py`. "
         "CLV = price taken × DraftKings' margin-free closing chance − 1; ± is a 95% interval. "
         "At the close is the same bet taken at the closing price: what the margin alone costs. "
         "The gap between the two is what our timing gained or lost. "
         "ROI is from the few settled legs and is mostly noise at this size.","",
         *(your_bets(bets,close) if bets else ["## Your bets","","None saved yet: save one from Build a slip, then run `pnpm intel bets:export`.",""]),
         "## 1. Archived daily picks","",
         f"{len(legs)} distinct legs in {len(glob.glob(os.path.join(HERE,'picks','*.json')))} archives; "
         f"{len(priced)} have a closing price on their line, {len(moved)} saw the line move, "
         f"{len(waiting)} have not finished, {len(scored)-len(priced)-len(moved)-len(waiting)} finished with no closing price.",""]
    if priced:
        rep+=table(priced,lambda r:f"{r['sport']} {r['market']}","Sport and market")+[""]
        rep+=table(priced,lambda r:band(r["chance"]),"Our chance")+[""]
        rep+=table(priced,lambda r:r["archived"],"Archived on")+[""]
    if moved:
        b=sum(r["line_better"] for r in moved)
        rep+=[f"Lines that moved by the close: {b} of {len(moved)} moved in our favour (we held a better line than the close).",""]
    hist=history()
    rep+=["## 2. History: winner sides bet at the opening price","",
          f"{len(hist):,} sides of finished games with DraftKings' opening and closing money lines "
          "(the collectors' caches: football's 20 fitting leagues, the American sports' collected leagues).",""]
    if hist:
        rep+=table(hist,lambda r:r["sport"],"Sport")+[""]
        rep+=table(hist,lambda r:band(r["chance"]),"Chance at the open")+[""]
        rule=[r for r in hist if r["chance"]>=0.6 and r["price"]>=1.05]
        rep+=["The daily picks' rule (chance at least 60%, price at least 1.05), applied at the open:",""]
        rep+=table(rule,lambda r:r["sport"],"Sport")+[""]
        rep+=table([r for r in hist if r["sport"]=="soccer"],lambda r:r["league"],"Football league")+[""]
    out=os.path.join(HERE,"out","clv.md"); open(out,"w").write("\n".join(rep)+"\n")
    print("\n".join(rep)); print(f"\nwritten {out}")

if __name__=="__main__": main()
