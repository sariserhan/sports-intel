"""Finished and upcoming matches with ESPN's DraftKings prices, this season and last, from ESPN's free endpoints.
Writes matches.json (every match, with its season) and odds.json (raw prices, cached: a finished match's
price does not change, so only new matches are fetched)."""
import json,gzip,urllib.request,concurrent.futures as cf,os,time,datetime as dt
LEAGUES=["eng.1","eng.2","eng.3","esp.1","esp.2","ita.1","ita.2","ger.1","ger.2","fra.1","ned.1","por.1","tur.1","sco.1","bel.1","aut.1","den.1","gre.1","ksa.1","bra.1"]
CUPS=["uefa.champions","uefa.europa","uefa.europa.conf"]
CALENDAR_YEAR={"bra.1"}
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
MONTHS={lg:season_months(calendar_year=lg in CALENDAR_YEAR) for lg in LEAGUES+CUPS}

def get(u,tries=3):
    for i in range(tries):
        try:
            r=urllib.request.urlopen(urllib.request.Request(u,headers={"Accept-Encoding":"gzip","User-Agent":"Mozilla/5.0"}),timeout=30);b=r.read()
            return json.loads(gzip.decompress(b) if r.headers.get("Content-Encoding")=="gzip" else b)
        except Exception:
            time.sleep(1+i)
    return None
def month(args):
    lg,m=args; d=get(f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lg}/scoreboard?dates={m}&limit=1000")
    out=[]
    for e in (d or {}).get("events",[]):
        c={x["homeAway"]:x for x in e["competitions"][0]["competitors"]}; st=e["status"]["type"]
        out.append({"league":lg,"season":season_of(lg,e["date"]),"id":e["id"],"date":e["date"],"done":st["completed"],"state":st["state"],
          "hid":c["home"]["team"]["id"],"aid":c["away"]["team"]["id"],"home":c["home"]["team"]["displayName"],"away":c["away"]["team"]["displayName"],
          "hs":int(c["home"].get("score") or 0) if st["completed"] else None,"as":int(c["away"].get("score") or 0) if st["completed"] else None})
    return out
def decimal(ml):
    """American moneyline to decimal odds."""
    if ml is None: return None
    ml=float(ml); return 1+ml/100 if ml>0 else 1+100/-ml
def odds(m):
    """Raw decimal prices for home, draw, away and the goals line, or None."""
    s=get(f"https://site.web.api.espn.com/apis/site/v2/sports/soccer/{m['league']}/summary?event={m['id']}")
    for o in ((s or {}).get("odds") or (s or {}).get("pickcenter") or []):
        h,d,a=(decimal((o.get(k) or {}).get("moneyLine")) for k in ("homeTeamOdds","drawOdds","awayTeamOdds"))
        if h and d and a and min(h,d,a)>1:
            return {"H":h,"D":d,"A":a,"line":o.get("overUnder"),"over":decimal(o.get("overOdds")),"under":decimal(o.get("underOdds"))}
    return None
if __name__=="__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with cf.ThreadPoolExecutor(10) as ex:
        rows=[r for chunk in ex.map(month,[(lg,m) for lg in MONTHS for m in MONTHS[lg]]) for r in chunk]
    rows=list({r["id"]:r for r in rows}.values())
    cache=json.load(open("odds.json")) if os.path.exists("odds.json") else {}
    cache={k:v for k,v in cache.items() if v is None or "H" in v}          # drop the old normalised format
    need=[r for r in rows if r["league"] in LEAGUES and r["done"] and r["id"] not in cache]
    with cf.ThreadPoolExecutor(8) as ex:
        for r,o in zip(need,ex.map(odds,need)): cache[r["id"]]=o
    json.dump(cache,open("odds.json","w")); json.dump(rows,open("matches.json","w"))
    done=[r for r in rows if r["league"] in LEAGUES and r["done"]]
    for s in sorted({r["season"] for r in done}):
        d=[r for r in done if r["season"]==s]; print(f"season {s}: {len(d)} finished league games, {sum(1 for r in d if cache.get(r['id']))} with prices")
