"""When the Analyst and the bookmakers name the same winner, is that pick right more often?

usage: agreement.py [--from 2025-12] [--set context] [--out research/analyst/agreement.json]

Walk-forward as in evaluate.py: each month's games forecast by an Analyst trained only on earlier
games, from game data only (the "context" set by default: everything known at 05:20 UTC, before
line-ups). On games with a DraftKings price, each side's likeliest result is compared:
  agree     both name the same result: how often it came in
  disagree  they differ: how often each was right
Also the side bets the bettors make (a team to win, never the draw): the market's favourite side,
with and without the Analyst agreeing, by the market's chance."""
import json,os,sys
import numpy as np

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
import evaluate as V

BANDS=[(0.0,0.5),(0.5,0.6),(0.6,0.7),(0.7,0.8),(0.8,1.01)]

def rate(xs):
    return {"games":len(xs),"right":round(sum(xs)/len(xs),4) if xs else None}

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    start=arg("--from","2025-12"); name=arg("--set","context"); out_path=arg("--out",os.path.join(HERE,"agreement.json"))
    for k in list(V.SETS):
        if k!=name: del V.SETS[k]
    import history
    matches=history.matches_all(json.load(open(os.path.join(V.ENGINE,"matches.json"))))
    tactics=json.load(open(os.path.join(HERE,"tactics.json")))
    odds=json.load(open(os.path.join(V.ENGINE,"odds.json")))
    rows=V.dataset(matches,tactics)
    V.add_impact(rows,matches,tactics)
    months,preds=V.run(rows,start,odds)
    pr=preds[name]
    agree,dis_market,dis_analyst=[],[],[]
    side={"agree":{b:[] for b in BANDS},"disagree":{b:[] for b in BANDS},"all":{b:[] for b in BANDS}}
    for r in rows:
        i=r[0]["id"]; p=pr.get(i); m=V.fair(odds.get(i))
        if not p or not m: continue
        y=V.outcome(r[0]); a=int(np.argmax(p)); k=int(np.argmax(m))
        if a==k: agree.append(int(k==y))
        else: dis_market.append(int(k==y)); dis_analyst.append(int(a==y))
        # The bettors' kind of pick: the market's likelier team to win.
        s=0 if m[0]>=m[2] else 2
        a_side=0 if p[0]>=p[2] else 2
        band=next(b for b in BANDS if b[0]<=m[s]<b[1])
        won=int(y==s)
        side["all"][band].append(won)
        side["agree" if a_side==s else "disagree"][band].append(won)
    lab=lambda b:f"{round(b[0]*100)}-{min(100,round(b[1]*100))}%"
    res={"months":months,"set":name,
         "likeliest_result":{"agree":rate(agree),"disagree_market_right":rate(dis_market),"disagree_analyst_right":rate(dis_analyst),
                             "market_all":rate(agree+dis_market),"agree_share":round(len(agree)/max(1,len(agree)+len(dis_market)),4)},
         "favourite_side_to_win":{k:{lab(b):rate(v) for b,v in d.items()} for k,d in side.items()}}
    json.dump(res,open(out_path,"w"),indent=1)
    print(json.dumps(res,indent=1))

if __name__=="__main__":
    main()
