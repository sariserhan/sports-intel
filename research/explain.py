"""Why the engine likes a pick, in one or two short paragraphs a reader can check.

The first paragraph is the price: what the bookmakers' price means as a chance, how legs priced
like it did in the last two seasons, what the engine therefore uses, and how the price has moved
since the market opened. The second is the checks: table, form, rest, missing players, and which
rule held it back or why none did. Every sentence comes from a number the engine used; nothing is
added that it did not look at."""
from markets import BUCKETS

SPORT={"soccer":"football","basketball":"basketball","hockey":"ice hockey","football":"American football","baseball":"baseball"}
MARKET={"winner":"winners","double_chance":"double-chance picks","handicap":"handicap picks","total":"totals"}
RESULT={"W":"won","D":"drew","L":"lost","T":"tied"}

def pct(x): return f"{x*100:.0f}%"
def ordinal(n): return f"{n}{'th' if 11<=n%100<=13 else {1:'st',2:'nd',3:'rd'}.get(n%10,'th')}"
def form_words(form): return " ".join(form) if form else None
def poss(name): return name+("'" if name.endswith("s") else "'s")
def days(x): return "7+ days" if x>=7 else f"{round(x)} day{'s' if round(x)!=1 else ''}"

def handicap_words(side,line):
    """What a handicap needs, in words. A whole-number line can land exactly, which returns the stake."""
    whole=float(line).is_integer()
    if line<0:
        return f"{side} must win by more than {-line:g}"+(f"; winning by exactly {-line:g} returns the stake." if whole else ".")
    return f"{side} cover unless they lose by more than {line:g}"+(f"; losing by exactly {line:g} returns the stake." if whole else ".")

def _band(cal,sport,market,chance):
    if chance<0.5: return None
    b=max(i for i,x in enumerate(BUCKETS[:-1]) if chance>=x)
    for r in cal.table(sport,market):
        if abs(r["from"]-BUCKETS[b])<1e-9: return r
    return None

def _price_paragraph(leg,game,cal):
    team={"home":game["home"],"away":game["away"]}
    s=[f"The bookmakers price {leg['pick'].lower() if leg['market']=='total' else leg['pick']} at {leg['price']:.2f}, "
       f"which is a {pct(leg['priced_chance'])} chance once their margin is taken out."]
    if leg["market"]=="handicap" and leg["line"] is not None:
        s.append(handicap_words(team[leg["side"]],leg["line"]))
    if leg["market"]=="double_chance": s.append(f"It wins if {team[leg['side']]} win or draw.")
    band=_band(cal,leg["sport"],leg["market"],leg["priced_chance"])
    what=f"{SPORT.get(leg['sport'],leg['sport'])} {MARKET.get(leg['market'],leg['market'])}"
    if band: s.append(f"In the last two seasons, {what} priced between {pct(band['from'])} and {pct(band['to'])} won {pct(band['won'])} of {band['n']:,} times.")
    if round(leg["chance"]*100)<round(leg["priced_chance"]*100):
        s.append(f"Legs of this market have won a little less often than priced overall, so the engine lowers the chance to {pct(leg['chance'])}.")
    elif band and band["won"]>band["priced"]+0.005:
        s.append(f"The engine never raises a chance above the price, so it uses {pct(leg['chance'])}.")
    else:
        s.append(f"The engine uses {pct(leg['chance'])}.")
    opening=(game.get("prices") or {}).get("open") or {}
    key={"home":"H","away":"A"}.get(leg["side"]) if leg["market"]=="winner" else None
    if key and opening.get(key):
        was,now=opening[key],leg["price"]
        if was-now>=0.03: s.append(f"The price has shortened from {was:.2f} when the market opened, so money has come in on this side.")
        elif now-was>=0.03: s.append(f"The price has drifted from {was:.2f} at the open, so the market has cooled on this side a little.")
        else: s.append(f"The price has hardly moved since the market opened ({was:.2f}).")
    return " ".join(s)

def _checks_paragraph(leg,game):
    home,away=game["home"],game["away"]; s=[]
    rank=game.get("rank") or {}
    if rank.get("home") and rank.get("away"):
        s.append(f"{home} are {ordinal(rank['home'])} and {away} {ordinal(rank['away'])} of {rank['of']}.")
    form=game.get("form") or {}
    parts=[f"{poss(n)} last five: {form_words(form.get(v))}" for v,n in (("home",home),("away",away)) if form.get(v)]
    if parts: s.append("; ".join(parts)+" (oldest first).")
    rest=game.get("rest_days")
    if rest and leg["sport"] in ("basketball","hockey"):
        b2b=[n for v,n in (("home",home),("away",away)) if rest.get(v) is not None and rest[v]<=1.2]
        if b2b: s.append(f"{' and '.join(b2b)} play on the second night of a back-to-back.")
        else: s.append(f"Rest since their last game: {home} {days(rest.get('home',7))}, {away} {days(rest.get('away',7))}.")
    out=game.get("key_out") or {}
    for v,n in (("home",home),("away",away)):
        if out.get(v): s.append(f"{n} are missing {', '.join(out[v])}.")
    if leg["held_because"]:
        s.append("It is held back and stays off every slip: "+"; ".join(leg["held_because"])+".")
    elif leg["market"]=="total":
        s.append("A total backs neither side, so the form checks do not apply"+(", and no key player of either side is listed out." if leg["sport"]!="soccer" and leg["sport"]!="baseball" else "."))
    else:
        mine=game["home"] if leg["side"]=="home" else game["away"]; theirs=game["away"] if leg["side"]=="home" else game["home"]
        s.append(f"No check holds it back: {mine} are not cold or on a losing run, {theirs} are not on a winning run"+
                 (f", and none of {poss(mine)} key players is listed out." if leg["sport"] in ("basketball","hockey","football") else "."))
    if game.get("can_go_to_extra_time") and leg["market"] in ("winner","double_chance"):
        s.append("This tie can go to extra time, but the pick settles on the score after 90 minutes.")
    if not leg["market_usable"] and leg.get("market_note"): s.append(f"Its market is not used on slips: {leg['market_note']}.")
    return " ".join(s) if s else None

def explain(leg,game,cal):
    """[price paragraph, checks paragraph] for one leg of one game."""
    return [p for p in (_price_paragraph(leg,game,cal),_checks_paragraph(leg,game)) if p]
