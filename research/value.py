"""The Value tab's track record: every value bet logged (pnpm intel value:log, out/value_log.json)
scored against the closing price and the result.

usage: value.py [--no-fetch] [--log out/value_log.json] [--out out/value_record.json]

A value bet is a price above Pinnacle's margin-free chance, at the book that paid most when it was
found. Its closing-line value is that price times the closing chance (DraftKings' closing price
without its margin, from ESPN's summary, as clv.py reads it) minus one: above zero means the price
taken was better than the market's last word before kickoff. Over many bets, beating the close is
the clearest early sign of a real edge; profit follows it but swings far more.

Closing prices come through clv.fetch and its cache, one ESPN summary per finished game."""
import json,os,sys
from collections import defaultdict

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
import clv

LOG=os.path.join(HERE,"out","value_log.json")
OUT=os.path.join(HERE,"out","value_record.json")
BOOK_NAMES={"draftkings":"DraftKings","betmgm":"BetMGM","fanduel":"FanDuel","betrivers":"BetRivers","espnbet":"theScore Bet","hardrockbet":"Hard Rock Bet","ballybet":"Bally Bet","betparx":"betPARX","kalshi":"Kalshi","polymarket":"Polymarket"}
SPORT_NAMES={"soccer":"Football","basketball":"Basketball","football":"American football","hockey":"Ice hockey","baseball":"Baseball"}

def scored(entries,close):
    """Each logged bet with clv, closing chance and result where the game has them."""
    out=[]
    for v in entries:
        leg={**v,"price":v["price"]}
        out.append({**v,**clv.score(leg,close.get(v["id"]))})
    return out

def row(group,rs):
    closed=[r for r in rs if "clv" in r]
    settled=[r for r in rs if r.get("won") in (0,1)]
    profit=sum((r["price"]-1) if r["won"]==1 else -1 for r in settled)
    return {"group":group,"n":len(rs),"edge":round(sum(r["edge"] for r in rs)/len(rs),4),
            "clv":round(sum(r["clv"] for r in closed)/len(closed),4) if closed else None,
            "beat":round(sum(r["clv"]>0 for r in closed)/len(closed),4) if closed else None,"closed":len(closed),
            "settled":len(settled),"won":sum(r["won"]==1 for r in settled),
            "expected":round(sum(r["fair"] for r in settled),2),"roi":round(profit/len(settled),4) if settled else None}

def record(rs,built):
    """All bets first, then by sport and by book, largest groups first; only games already played."""
    played=[r for r in rs if r["kickoff"]<=built]
    groups=defaultdict(list)
    for r in played:
        groups[SPORT_NAMES.get(r["sport"],r["sport"])].append(r)
        groups[f"At {BOOK_NAMES.get(r['book'],r['book'])}"].append(r)
    rows=[row("all",played)] if played else []
    rows+=[row(k,v) for k,v in sorted(groups.items(),key=lambda kv:(-len(kv[1]),kv[0]))]
    return {"built":built,"since":min((r["found"] for r in rs),default=None),"logged":len(rs),
            "settled":sum(r.get("won") in (0,1) for r in played),"rows":rows}

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    log_path,out_path=arg("--log",LOG),arg("--out",OUT)
    entries=list((json.load(open(log_path)) if os.path.exists(log_path) else {}).values())
    import datetime as dt
    built=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
    games=[{"id":v["id"],"sport":v["sport"],"competition":v["competition"],"kickoff":v["kickoff"]} for v in entries]
    close=clv.fetch(list({g["id"]:g for g in games}.values()),"--no-fetch" not in sys.argv)
    rec=record(scored(entries,close),built)
    json.dump(rec,open(out_path,"w"))
    top=rec["rows"][0] if rec["rows"] else None
    print(f"{rec['logged']} value bets logged, {rec['settled']} settled"+(f"; against the close {top['clv']:+.1%} over {top['closed']}" if top and top["clv"] is not None else ""))

if __name__=="__main__":
    main()
