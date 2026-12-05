"""Older seasons for the Analyst only: every game of the covered competitions from July 2023 (January
2023 for calendar-year leagues) up to where research/engine/matches.json starts, from ESPN's free
scoreboard. The engine and its refits never read this file; it gives the Analyst's ratings, styles
and line-ups more games to learn from.

usage: history.py        writes research/analyst/history.json once; later runs add only missing months"""
import concurrent.futures as cf,json,os,sys

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,os.path.join(HERE,"..","engine"))
import collect as C

HISTORY=os.path.join(HERE,"history.json")
START={False:(2023,7),True:(2023,1)}

def months(calendar_year,until):
    y,m=START[calendar_year]; out=[]
    while "%d%02d"%(y,m)<until:
        out.append("%d%02d"%(y,m)); y,m=(y+1,1) if m==12 else (y,m+1)
    return out

def load(path=HISTORY):
    return json.load(open(path)) if os.path.exists(path) else []

def matches_all(engine_matches):
    """The engine's games and the older ones, each once (the engine's copy wins)."""
    by={m["id"]:m for m in load()}
    by.update({m["id"]:m for m in engine_matches})
    return list(by.values())

def main():
    leagues=[lg for lg in C.MONTHS if lg not in C.NATIONS]
    have=load(); done={(m["league"],m["date"][:7].replace("-","")) for m in have}
    jobs=[(lg,mo) for lg in leagues for mo in months(lg in C.CALENDAR_YEAR,min(C.MONTHS[lg])) if (lg,mo) not in done]
    def one(job):
        try: return C.month(job)
        except Exception: return []
    with cf.ThreadPoolExecutor(8) as ex:
        rows=[r for chunk in ex.map(one,jobs) for r in chunk]
    by={m["id"]:m for m in have+rows if m.get("done")}
    json.dump(list(by.values()),open(HISTORY,"w"),separators=(",",":"))
    print(f"History: {len(jobs)} months read, {len(by)} finished games kept")

if __name__=="__main__":
    main()
