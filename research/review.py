"""The picks' track record: each day's picks are archived before kickoff, then settled against
results and compared with what the engine expected.

usage: review.py archive WEEKLY_JSON        save today's picks to research/picks/DATE.json, once a day
       review.py report [--out PATH]        settle every archived pick and write the analysis

The archive keeps every leg that passed every check and the slips built from them, with the
price and chance at that moment. A leg that appears on several days counts once, from the first
day it was picked, so a later price cannot flatter it. A day's file is never rewritten: the first
run of the day is the record. Results come from the two collectors (research/engine/matches.json
and research/multi/games.json), so run them first."""
import json,math,os,sys,glob,datetime as dt
from collections import defaultdict
ROOT=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,ROOT)
from markets import settle

ARCHIVE=os.path.join(ROOT,"picks")
# priced_chance (the market's chance without its margin) is archived from 3 Dec 2026; older days lack it.
LEG_KEYS=("id","sport","competition","kickoff","home","away","market","side","line","pick","price","chance","priced_chance")
# Below this many settled picks, a group's lead or lag on its price is mostly luck.
ENOUGH=100
BANDS=[(0.6,0.7),(0.7,0.8),(0.8,0.9),(0.9,1.0001)]

def key(l): return f'{l["id"]}|{l["market"]}|{l["side"]}|{l["line"]}'

SIZES={1:"single",2:"double",3:"treble"}

def _offered(slips,sure=None):
    """(kind, slip) for each slip a page offered: the "best" list (since 6 Dec 2026), named by size,
    the surest-winners slips ("surest 5"), and the 10x ("ten") and long slips."""
    out=[(SIZES.get(s["legs"],f'{s["legs"]} legs'),s) for s in slips.get("best",[])]
    if slips.get("combined"): out.append(("70%+ Combined Confidence",slips["combined"]))
    out+=[(f"surest {n}",s) for n,s in ((sure or {}).get("slips") or {}).items()]
    out+=[(f"{n}× target",s) for n,s in slips.get("targets",{}).items() if s]
    out+=[(f"Millionaire Picks ${int(stake):,}",s) for stake,s in slips.get("millionaire",{}).items() if s]
    return out+[(k,slips[k]) for k in ("ten","long") if slips.get(k)]

def _published(tab):
    for label,group in (("Weekly",tab),("Daily",tab.get("daily"))):
        if not group: continue
        for kind,s in _offered(group["slips"],group.get("sure")):
            yield (f"{label} {kind}" if "daily" in tab else kind),s

def archive(weekly_path,day=None,directory=ARCHIVE):
    """Write today's compact record unless it exists. Returns the path, or None if kept."""
    w=json.load(open(weekly_path)); day=day or w["built"][:10]
    os.makedirs(directory,exist_ok=True); path=os.path.join(directory,f"{day}.json")
    if os.path.exists(path): return None
    legs={}; press_held={}
    passes=lambda l:l["market_usable"] and l["chance"]>=w["rules"]["min_leg"] and l["price"]>=w["rules"].get("min_price",0)
    for tab in w["tabs"].values():
        for _,s in _published(tab):
            for l in (s or {}).get("picks",[]): legs[key(l)]={k:l.get(k) for k in LEG_KEYS}
        for row in tab["rows"]:
            for l in row["legs"]:
                if passes(l) and not l["held_because"]:
                    legs[key(l)]={k:l.get(k) for k in LEG_KEYS}
                # Held only by the local press (weekly.press_holds): kept apart, so the report can say
                # whether holding them helped. They are never part of the picks' record.
                elif passes(l) and all(h.startswith("local press") for h in l["held_because"]):
                    press_held[key(l)]={k:l.get(k) for k in LEG_KEYS}|{"held_because":l["held_because"]}
    slips={t:{kind:{"legs":[key(l) for l in s["picks"]],"price":s["combined_price"],"chance":s["chance_all_win"]}
              for kind,s in _published(tab)} for t,tab in w["tabs"].items()}
    kinds=["single","double","treble","surest 3","surest 5","surest 8","70%+ Combined Confidence",
           "1.5× target","2× target","3× target","ten","long"]
    evaluated={t:[label+" "+k for label in ("Daily","Weekly") for k in kinds]+
               [f"Weekly Millionaire Picks ${stake:,}" for stake in (100,1000,10000)]
               for t,tab in w["tabs"].items() if tab.get("daily")}
    json.dump({"evaluated":evaluated,"built":w["built"],"window":w["window"],"rules":w["rules"],"legs":sorted(legs.values(),key=lambda l:(l["kickoff"],l["id"])),"slips":slips,
               "press_held":sorted(press_held.values(),key=lambda l:(l["kickoff"],l["id"]))},
              open(path,"w"),indent=0,ensure_ascii=False)
    return path

def results():
    """event id -> (home score, away score, finish) for finished games in both collectors."""
    out={}
    for path in (os.path.join(ROOT,"engine","matches.json"),os.path.join(ROOT,"multi","games.json")):
        if os.path.exists(path):
            for g in json.load(open(path)):
                if g.get("hs") is not None: out[g["id"]]=(g["hs"],g["as"],g.get("finish"))
    return out

def outcome(l,res):
    r=res.get(l["id"])
    if r is None: return "pending"
    won=settle(l,r[0],r[1],r[2],l["sport"])
    return "void" if won is None else "won" if won else "lost"

def _tally(rows):
    settled=[r for r in rows if r["result"] in ("won","lost")]
    return {"settled":len(settled),"won":sum(r["result"]=="won" for r in settled),"expected":round(sum(r["chance"] for r in settled),2),
            "profit":round(sum((r["price"]-1) if r["result"]=="won" else -1 for r in settled),2)}

def _against(rows):
    """Do these picks win more often than their price says? The price says 1/price: what a pick must
    win to break even. More wins than that, by more than luck explains, is an edge over the bookmaker.
    Luck is two standard errors of the count, sqrt(sum q(1-q))."""
    s=[r for r in rows if r["result"] in ("won","lost")]
    if not s: return {"settled":0}
    q=[1/r["price"] for r in s]; won=sum(r["result"]=="won" for r in s)
    need=sum(q); luck=2*math.sqrt(sum(x*(1-x) for x in q)); gap=won-need
    fair=[r["priced_chance"] for r in s if r.get("priced_chance")]
    verdict=("too early" if len(s)<ENOUGH else "beating the price" if gap>luck else "behind the price" if gap<-luck else "level with the price")
    return {"settled":len(s),"won":won,"engine":round(sum(r["chance"] for r in s),2),"price":round(need,2),"luck":round(luck,2),
            "gap":round(gap,2),"profit":round(sum((r["price"]-1) if r["result"]=="won" else -1 for r in s),2),
            "market":round(sum(fair),2) if len(fair)==len(s) else None,"verdict":verdict}

def _forecast_scores(rows):
    """Paired Brier scores on identical settled picks, using first quotes."""
    pairs=[r for r in rows if r["result"] in ("won","lost") and r.get("priced_chance") is not None]
    if not pairs: return None
    def score(field):
        return sum((r[field]-(r["result"]=="won"))**2 for r in pairs)/len(pairs)
    return {"n":len(pairs),"model":score("chance"),"market":score("priced_chance")}

def _calibration(rows):
    """Descriptive flag only: below forecast in both chronological halves,
    with a meaningful overall gap. Repeated fixtures are not independent."""
    out=_tally(rows)
    if len(rows)<ENOUGH: return out
    ordered=sorted(rows,key=lambda s:s["day"])
    mid=len(ordered)//2
    if all(sum(s["chance"]-(s["result"]=="won") for s in part)>=.05*len(part)
           for part in (ordered[:mid],ordered[mid:])):
        out["below_forecast"]=True
    return out

def recommendation_history(by_kind, publications, today):
    """Only count skips when an archive explicitly recorded the evaluated types."""
    history={}
    for tab,kind in sorted(set(by_kind)|set(publications)):
        windows={}
        for n in (7,30,90):
            start=(today-dt.timedelta(days=n-1)).isoformat()
            days={d:yes for d,yes in publications[tab,kind].items() if start<=d<=today.isoformat()}
            sample=sorted((s for s in by_kind.get((tab,kind),[]) if start<=s["day"]<=today.isoformat()
                           and s["picks"] and all(l["result"] in ("won","lost") for l in s["picks"])),key=lambda s:s["day"])
            streak=worst=0
            for s in sample:
                streak=streak+1 if s["result"]=="lost" else 0
                worst=max(worst,streak)
            windows[str(n)]={**_tally(sample),"longest":worst,"qualified":sum(days.values()),
                             "skipped":len(days)-sum(days.values())}
        history.setdefault(tab,{})[kind]=windows
    return history

def _performance(slips,by_kind,today):
    """Use publication dates, not settlement dates. Require complete outcomes so
    early losses don't skew a window while possible winners are still pending."""
    def band(s):
        p=s["chance"]
        return ("Under 50%" if p<.5 else "50–<60%" if p<.6 else "60–<70%" if p<.7
                else "70–<75%" if p<.75 else "75–<80%" if p<.8 else "80%+")
    def dimension(s,key):
        values={l[key] for l in s["picks"]}
        return next(iter(values)) if len(values)==1 else "Mixed"
    def grouped(rows,key):
        groups=defaultdict(list)
        for s in rows: groups[key(s)].append(s)
        return {k:_calibration(v) for k,v in sorted(groups.items())}
    categories=defaultdict(dict)
    for (_,kind),group in by_kind.items():
        for s in group: categories[kind][id(s)]=s
    windows={}
    for name,n in (("7 days",7),("30 days",30),("Lifetime",None)):
        start=(today-dt.timedelta(days=n-1)).isoformat() if n else ""
        sample=[s for s in slips if start<=s["day"]<=today.isoformat() and s["picks"]
                and all(l["result"] in ("won","lost") for l in s["picks"])]
        ids={id(s) for s in sample}
        losses=[s for s in sample if len(s["picks"])>1 and s["result"]=="lost"]
        windows[name]={"multi_losses":len(losses),
                       "one_miss":sum(sum(p["result"]=="lost" for p in s["picks"])==1 for s in losses),
                       "by_size":grouped(sample,lambda s:str(len(s["picks"]))),
                       "all":_tally(sample),"confidence":grouped(sample,band),
                       "sport":grouped(sample,lambda s:dimension(s,"sport")),
                       "competition":grouped(sample,lambda s:dimension(s,"competition")),
                       "category":{k:_calibration(rows) for k,g in sorted(categories.items())
                                   if (rows:=[s for i,s in g.items() if i in ids])}}
    return windows

def report(today=None,directory=ARCHIVE,res=None):
    res=results() if res is None else res; first={}; held={}; days=sorted(glob.glob(os.path.join(directory,"*.json")))
    slips=[]; by_kind=defaultdict(list); publications=defaultdict(dict)
    for path in days:
        rec=json.load(open(path)); day=os.path.basename(path)[:10]
        legs={key(l):l for l in rec["legs"]}
        for k,l in legs.items(): first.setdefault(k,{**l,"day":day})
        for l in rec.get("press_held",[]): held.setdefault(key(l),{**l,"day":day})
        # Two pages can build the very same slip (a mix of one sport is that sport's slip). It is one
        # bet, so it counts once, under the first page, and names every page that showed it.
        seen={}
        for tab,kinds in rec["slips"].items():
            for kind in set(kinds) | set(rec.get("evaluated",{}).get(tab,[])):
                publications[tab,kind][day]=bool(kinds.get(kind))
            for kind,s in kinds.items():
                if not s: continue
                same=seen.get(frozenset(s["legs"]))
                if same is not None:
                    by_kind[tab,kind].append(same)
                    if tab not in same["tabs"]: same["tabs"].append(tab)
                    continue
                ls=[legs[k] for k in s["legs"] if k in legs]
                if not ls or len(ls)!=len(s["legs"]): continue
                outs=[outcome(l,res) for l in ls]
                if all(o=="void" for o in outs): continue
                state="lost" if "lost" in outs else "pending" if "pending" in outs else "won"
                paid=1.0
                for l,o in zip(ls,outs):
                    if o!="void": paid*=l["price"]
                slips.append({"day":day,"tab":tab,"tabs":[tab],"kind":kind,"legs":len(ls),"price":round(paid if state=="won" else s["price"],2),"chance":s["chance"],
                              "result":state,"picks":[{"pick":l["pick"],"sport":l["sport"],"competition":l["competition"],"kickoff":l["kickoff"],"price":l["price"],"chance":l["chance"],"result":o} for l,o in zip(ls,outs)]})
                seen[frozenset(s["legs"])]=slips[-1]
                by_kind[tab,kind].append(slips[-1])
    rows=[{**l,"result":outcome(l,res)} for l in first.values()]
    by=lambda f:{k:_tally([r for r in rows if f(r)==k]) for k in sorted({f(r) for r in rows})}
    band=lambda r:next((f"{lo:.0%}-{min(hi,1):.0%}" for lo,hi in BANDS if lo<=r["chance"]<hi),"under 60%")
    today=today or dt.date.today()
    recent=[r for r in rows if r["result"] in ("won","lost","void") and r["kickoff"][:10]>=(today-dt.timedelta(days=7)).isoformat()]
    slip_rows=[{"tab":t,"kind":k,"settled":len(ss),"won":sum(s["result"]=="won" for s in ss),"expected":round(sum(s["chance"] for s in ss),2),
                "profit":round(sum((s["price"]-1) if s["result"]=="won" else -1 for s in ss),2)}
               for (t,k),group in sorted(by_kind.items()) if (ss:=[s for s in group if s["result"]!="pending"])]
    done=[s for s in slips if s["result"]!="pending"]
    # Each distinct slip once, for the headline: a page's row above still counts the slip it showed.
    distinct={"settled":len(done),"won":sum(s["result"]=="won" for s in done),"expected":round(sum(s["chance"] for s in done),2),
              "profit":round(sum((s["price"]-1) if s["result"]=="won" else -1 for s in done),2)}
    return {"built":dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),"days":[os.path.basename(p)[:10] for p in days],
            "legs":{"all":_tally(rows),"by_sport":by(lambda r:r["sport"]),"by_market":by(lambda r:r["market"]),"by_band":by(band),
                    "pending":sum(r["result"]=="pending" for r in rows)},
            "against":{"all":_against(rows),"by_sport":{k:_against([r for r in rows if r["sport"]==k]) for k in sorted({r["sport"] for r in rows})},
                       "by_market":{k:_against([r for r in rows if r["market"]==k]) for k in sorted({r["market"] for r in rows})},
                       "by_band":{k:_against([r for r in rows if band(r)==k]) for k in sorted({band(r) for r in rows})},
                       "enough":ENOUGH},
            # Legs the local-press rule held back: winning less often than their price says means it helped.
            "press_held":(lambda hr:{**_tally(hr),"against":_against(hr),"pending":sum(r["result"]=="pending" for r in hr)})([{**l,"result":outcome(l,res)} for k,l in held.items() if k not in first]),
            "recommendation_history":recommendation_history(by_kind,publications,today),
            "forecast_scores":_forecast_scores(rows),"performance":_performance(slips,by_kind,today),
            "slips":slip_rows,"distinct_slips":distinct,"recent_slips":sorted([s for s in slips if s["result"]!="pending"],key=lambda s:(s["day"],s["tab"],s["kind"]))[-24:],
            "recent_legs":sorted(recent,key=lambda r:r["kickoff"],reverse=True)[:60]}

if __name__=="__main__":
    if sys.argv[1:2]==["archive"]:
        p=archive(sys.argv[2]); print(f"archived {p}" if p else "today's picks are already archived")
    elif sys.argv[1:2]==["report"]:
        out=report(); path=sys.argv[sys.argv.index("--out")+1] if "--out" in sys.argv else None
        text=json.dumps(out,indent=1,ensure_ascii=False)
        if path: open(path,"w").write(text)
        else: print(text)
    else: print(__doc__)
