"""Monthly refit, run by .github/workflows/monthly-refit.yml after collect.py.

Walks forward over the last six finished months (fit on everything before a month, predict
it) for three settings: the bookmakers' own margin-free price, that price with the favourite
correction, and the full set of factors. A fitted setting is kept only if it beats the
bookmakers over those months combined by at least MIN_GAIN; otherwise the engine uses the
bookmakers' price as it is. The kept setting is then refitted on every match.

Teams start each season from half of last season's rating (CARRY). The 28 Nov 2026 walk-forward
found carry made no measurable difference, because the price already knows who is strong."""
import json,os,datetime as dt
import numpy as np
from data import load,HERE
from model import fit,predict,BOOKMAKERS
from engine import FEATURES,fair
from walkforward import run,logloss,roi,month,age

CARRY=0.5; MONTHS=6; MIN_GAIN=0.001
SETTINGS={"bookmakers only":None,"favourite correction":False,"full factors":True}

if __name__=="__main__":
    os.chdir(HERE)
    today=dt.date.today(); this_month=f"{today:%Y-%m}"
    rows=load(CARRY)
    months=sorted({month(r) for r in rows if month(r)<this_month and sum(month(x)==month(r) for x in rows)>=150})[-MONTHS:]
    if len(months)<3:
        print(f"Only {len(months)} finished months with enough matches. Weights left as they were."); raise SystemExit(0)
    preds={}
    for name,factors in SETTINGS.items():
        if factors is None: preds[name]={r["m"]["id"]:p for r,p in zip(rows,predict(BOOKMAKERS,rows)) if month(r) in months}
        else: preds[name]=run(rows,CARRY,None,"both seasons",factors,months)
    common=[r for r in rows if all(r["m"]["id"] in p for p in preds.values())]
    scores={n:logloss(common,p) for n,p in preds.items()}
    fitted=min(("favourite correction","full factors"),key=scores.get)
    kept=scores[fitted]<=scores["bookmakers only"]-MIN_GAIN
    choice=fitted if kept else "bookmakers only"
    theta=fit(rows,factors=SETTINGS[choice]) if kept else BOOKMAKERS
    home65=lambda r,p,q,o:[0] if p[0]>=.65 else []
    bets,ret=roi(common,preds[choice],home65)
    json.dump({"setting":choice,"carry":CARRY,"features":FEATURES,"theta":[float(x) for x in theta],"refitted":today.isoformat(),
               "tested_months":months,"log_loss":scores},open("weights.json","w"),indent=1)
    line=(f"| {today} | {months[0]} to {months[-1]} | {len(common)} | {scores['bookmakers only']:.4f} | {scores['favourite correction']:.4f} | "
          f"{scores['full factors']:.4f} | {choice} | {bets} bets, {ret:+.1%} |")
    log="REFITS.md"
    if not os.path.exists(log):
        open(log,"w").write("# Monthly refits\n\nWalk-forward log-loss over the last six finished months, win/draw/away, lower is better. "
          f"A fitted setting is used only if it beats the bookmakers by {MIN_GAIN}. The last column stakes 1 unit on every home side "
          "the chosen setting rates 65% or more, at DraftKings' price.\n\n"
          "| Refitted | Months tested | Matches | Bookmakers | Favourite correction | Full factors | Used | Home 65%+ at the price |\n"
          "|---|---|---|---|---|---|---|---|\n")
    open(log,"a").write(line+"\n"); print(line)
    if os.environ.get("GITHUB_STEP_SUMMARY"): open(os.environ["GITHUB_STEP_SUMMARY"],"a").write(open(log).read())
