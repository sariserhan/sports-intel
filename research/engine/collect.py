"""Finished and upcoming matches with ESPN's DraftKings prices, this season and last, from ESPN's free endpoints.
Writes matches.json (every match, with its season), odds.json (raw prices) and stats.json (shots,
possession, corners, red cards). Both are cached: a finished match's do not change, so only new
matches are fetched."""
import json,gzip,urllib.request,concurrent.futures as cf,os,time,datetime as dt
LEAGUES=["eng.1","eng.2","eng.3","esp.1","esp.2","ita.1","ita.2","ger.1","ger.2","fra.1","ned.1","por.1","tur.1","sco.1","bel.1","aut.1","den.1","gre.1","ksa.1","bra.1"]
# Not in the fitting set: priced from the bookmakers alone, with form from each club's league games.
UEFA=["uefa.champions","uefa.europa","uefa.europa.conf"]
DOMESTIC_CUPS=["eng.fa","eng.league_cup","esp.copa_del_rey","ita.coppa_italia","ger.dfb_pokal","fra.coupe_de_france",
               "ned.cup","por.taca.portugal","sco.tennents","sco.cis","ksa.kings.cup"]   # ESPN has no Turkish Cup
AMERICAS_CUPS=["conmebol.libertadores","conmebol.sudamericana","concacaf.champions"]
CUPS=UEFA+DOMESTIC_CUPS+AMERICAS_CUPS
# Leagues outside the fitting set: priced from the bookmakers alone, each with its own table and form.
# MLS uses regular-season games for its table and prices playoff games like cup ties. League Two
# and the National League also give form to the lower-division clubs met in the FA Cup.
OTHER_LEAGUES=["usa.1","eng.4","eng.5",
               # Added 3 Dec 2026 at the owner's request: ESPN has their games and DraftKings' prices.
               # Romania, the Czech Republic and Cyprus are listed without games; Bulgaria, Croatia,
               # Slovakia and Slovenia are not on ESPN at all.
               "jpn.1","rsa.1","aus.1","nor.1","swe.1","chi.1","arg.1","col.1",
               # Second tiers that play through the winter, added the same day.
               "fra.2","ned.2","sco.2"]
# National teams: priced from the bookmakers alone, form from their own Nations League games
# (league phase Sep-Nov, play-offs and quarter-finals in March, finals in June). Groups are four
# teams across four tiers, so there is no table for top 5 v bottom 5.
NATIONS=["uefa.nations"]
CALENDAR_YEAR={"bra.1","usa.1","jpn.1","nor.1","swe.1","chi.1","arg.1","col.1",*AMERICAS_CUPS}
SEASONS_BACK=1   # last season too: it may teach how prices relate to results, never a team's strength

def season_of(league, date):
    """Season label: the start year, from July for European leagues, the calendar year for Brazil."""
    d=dt.date.fromisoformat(date[:10])
    return d.year if league in CALENDAR_YEAR or d.month>=7 else d.year-1
def season_months(today=None, calendar_year=False, back=SEASONS_BACK):
    """Months from the start of the season `back` seasons ago up to next month."""
    today=today or dt.date.today()
    y=today.year if calendar_year or today.month>=7 else today.year-1
    y,m=(y-back,1 if calendar_year else 7)
    end=(today.year+(today.month==12),today.month%12+1); out=[]
    while (y,m)<=end:
        out.append("%d%02d"%(y,m)); y,m=(y+1,1) if m==12 else (y,m+1)
    return out
MONTHS={lg:season_months(calendar_year=lg in CALENDAR_YEAR) for lg in LEAGUES+CUPS+OTHER_LEAGUES+NATIONS}

def get(u,tries=5):
    for i in range(tries):
        try:
            r=urllib.request.urlopen(urllib.request.Request(u,headers={"Accept-Encoding":"gzip","User-Agent":"Mozilla/5.0"}),timeout=30);b=r.read()
            return json.loads(gzip.decompress(b) if r.headers.get("Content-Encoding")=="gzip" else b)
        except Exception:
            time.sleep(1+i)
    return None
def month(args):
    lg,m=args; d=get(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lg}/scoreboard?dates={m}&limit=1000")
    # A month that would not load must stop the run: carrying on would drop its games silently
    # and the refit would fit on a gap. An empty month comes back as {"events": []}, not None.
    if d is None: raise RuntimeError(f"ESPN scoreboard did not load: {lg} {m}")
    out=[]
    for e in (d or {}).get("events",[]):
        c={x["homeAway"]:x for x in e["competitions"][0]["competitors"]}; st=e["status"]["type"]
        out.append({"league":lg,"season":season_of(lg,e["date"]),"id":e["id"],"date":e["date"],"done":st["completed"],"state":st["state"],
          "hid":c["home"]["team"]["id"],"aid":c["away"]["team"]["id"],"home":c["home"]["team"]["displayName"],"away":c["away"]["team"]["displayName"],
          "stage":(e.get("season") or {}).get("slug"),"finish":st.get("shortDetail"),   # FT, AET or FT-Pens
          "venue":(e["competitions"][0].get("venue") or {}).get("fullName"),
          "hs":int(c["home"].get("score") or 0) if st["completed"] else None,"as":int(c["away"].get("score") or 0) if st["completed"] else None})
    return out
def decimal(ml):
    """American moneyline to decimal odds."""
    if ml is None: return None
    ml=float(ml); return 1+ml/100 if ml>0 else 1+100/-ml
STATS={"totalShots":"shots","shotsOnTarget":"on_target","possessionPct":"possession","wonCorners":"corners","redCards":"red"}
def summary(m):
    """(prices, match statistics) from one summary call. Statistics: shots, shots on target,
    possession, corners and red cards per side, or None when ESPN has none."""
    s=get(f"https://site.web.api.espn.com/apis/site/v2/sports/soccer/{m['league']}/summary?event={m['id']}")
    stats={}
    for t in ((s or {}).get("boxscore") or {}).get("teams",[]):
        side="home" if t["team"]["id"]==m["hid"] else "away" if t["team"]["id"]==m["aid"] else None
        vals={STATS[x["name"]]:x.get("displayValue") for x in t.get("statistics",[]) if x["name"] in STATS}
        try:
            if side and "shots" in vals and "on_target" in vals: stats[side]={k:float(v) for k,v in vals.items() if v not in (None,"")}
        except ValueError: pass
    return _prices(s),(stats if len(stats)==2 else None)
def odds(m): return summary(m)[0]
def american(v):
    """An American price given as a number or text ("+230", "-285", "EVEN") to decimal, or None."""
    if v is None: return None
    t=str(v).strip().upper()
    if t in ("EVEN","EV","PK"): return 2.0
    try: return decimal(float(t))
    except ValueError: return None
def markets(o):
    """The spread (handicap) and the opening money lines from one ESPN price entry. The spread
    line is the home side's: +0.5 in football means home or draw. None where ESPN has none."""
    sp=o.get("pointSpread") or {}; ml=o.get("moneyline") or {}
    line=(sp.get("home") or {}).get("close",{}).get("line")
    try: line=float(str(line).replace("+","")) if line not in (None,"") else o.get("spread")
    except ValueError: line=o.get("spread")
    opening={k:american(((ml.get(side) or {}).get("open") or {}).get("odds")) for k,side in (("H","home"),("D","draw"),("A","away"))}
    return {"hcap":line,"hcap_home":decimal((o.get("homeTeamOdds") or {}).get("spreadOdds")),"hcap_away":decimal((o.get("awayTeamOdds") or {}).get("spreadOdds")),
            "open":{k:v for k,v in opening.items() if v}}
def _prices(s):
    """Raw decimal prices for home, draw, away, the goals line, the handicap and the opening
    money lines, or None."""
    for o in ((s or {}).get("odds") or (s or {}).get("pickcenter") or []):
        h,d,a=(decimal((o.get(k) or {}).get("moneyLine")) for k in ("homeTeamOdds","drawOdds","awayTeamOdds"))
        if h and d and a and min(h,d,a)>1:
            return {"H":h,"D":d,"A":a,"line":o.get("overUnder"),"over":decimal(o.get("overOdds")),"under":decimal(o.get("underOdds")),**markets(o)}
    return None
if __name__=="__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with cf.ThreadPoolExecutor(6) as ex:
        rows=[r for chunk in ex.map(month,[(lg,m) for lg in MONTHS for m in MONTHS[lg]]) for r in chunk]
    rows=list({r["id"]:r for r in rows}.values())
    cache=json.load(open("odds.json")) if os.path.exists("odds.json") else {}
    # Drop the old normalised format, and prices stored before the handicap was kept.
    cache={k:v for k,v in cache.items() if v is None or ("H" in v and "hcap" in v)}
    stats=json.load(open("stats.json")) if os.path.exists("stats.json") else {}
    need=[r for r in rows if r["league"] in LEAGUES and r["done"] and (r["id"] not in cache or r["id"] not in stats)]
    with cf.ThreadPoolExecutor(8) as ex:
        for r,(o,st) in zip(need,ex.map(summary,need)): cache[r["id"]]=o; stats[r["id"]]=st
    json.dump(cache,open("odds.json","w")); json.dump(stats,open("stats.json","w")); json.dump(rows,open("matches.json","w"))
    done=[r for r in rows if r["league"] in LEAGUES and r["done"]]
    for s in sorted({r["season"] for r in done}):
        d=[r for r in done if r["season"]==s]; print(f"season {s}: {len(d)} finished league games, {sum(1 for r in d if cache.get(r['id']))} with prices, {sum(1 for r in d if stats.get(r['id']))} with statistics")
