"""This season's finished matches with closing DraftKings odds, from ESPN's free endpoints."""
import json,gzip,urllib.request,concurrent.futures as cf,os,time,datetime as dt
LEAGUES=["eng.1","eng.2","eng.3","esp.1","esp.2","ita.1","ita.2","ger.1","ger.2","fra.1","ned.1","por.1","tur.1","sco.1","bel.1","aut.1","den.1","gre.1","ksa.1","bra.1"]
CUPS=["uefa.champions","uefa.europa","uefa.europa.conf"]
def season_months(today=None, calendar_year=False):
    """Months of the current season up to next month: from January for calendar-year leagues, else from July."""
    today=today or dt.date.today()
    y,m=(today.year,1) if calendar_year else ((today.year,7) if today.month>=7 else (today.year-1,7))
    out=[]
    while (y,m)<=(today.year+(today.month==12),today.month%12+1):
        out.append("%d%02d"%(y,m)); y,m=(y+1,1) if m==12 else (y,m+1)
    return out
CALENDAR_YEAR={"bra.1"}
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
        c={x["homeAway"]:x for x in e["competitions"][0]["competitors"]}
        st=e["status"]["type"]
        out.append({"league":lg,"id":e["id"],"date":e["date"],"done":st["completed"],"state":st["state"],
          "hid":c["home"]["team"]["id"],"aid":c["away"]["team"]["id"],"home":c["home"]["team"]["displayName"],"away":c["away"]["team"]["displayName"],
          "hs":int(c["home"].get("score") or 0) if st["completed"] else None,"as":int(c["away"].get("score") or 0) if st["completed"] else None})
    return out
def implied(ml):
    if ml is None: return None
    ml=float(ml); return 100/(ml+100) if ml>0 else -ml/(-ml+100)
def odds(m):
    s=get(f"https://site.web.api.espn.com/apis/site/v2/sports/soccer/{m['league']}/summary?event={m['id']}")
    for o in ((s or {}).get("odds") or (s or {}).get("pickcenter") or []):
        h,a,d=implied(o.get("homeTeamOdds",{}).get("moneyLine")),implied(o.get("awayTeamOdds",{}).get("moneyLine")),implied(o.get("drawOdds",{}).get("moneyLine"))
        if h and a and d:
            t=h+a+d; po,pu=implied(o.get("overOdds")),implied(o.get("underOdds"))
            return {"h":h/t,"d":d/t,"a":a/t,"line":o.get("overUnder"),"pover":po/(po+pu) if po and pu else None}
    return None
if __name__=="__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    with cf.ThreadPoolExecutor(10) as ex:
        rows=[r for chunk in ex.map(month,[(lg,m) for lg in MONTHS for m in MONTHS[lg]]) for r in chunk]
    rows=list({r["id"]:r for r in rows}.values())
    cache=json.load(open("odds.json")) if os.path.exists("odds.json") else {}
    need=[r for r in rows if r["league"] in LEAGUES and r["done"] and r["id"] not in cache]
    with cf.ThreadPoolExecutor(8) as ex:
        for r,o in zip(need,ex.map(odds,need)): cache[r["id"]]=o
    json.dump(cache,open("odds.json","w"))
    json.dump(rows,open("matches.json","w"))
    done=[r for r in rows if r["league"] in LEAGUES and r["done"]]
    print(len(rows),"matches,",len(done),"finished league games,",sum(1 for r in done if cache.get(r["id"])),"with odds")
