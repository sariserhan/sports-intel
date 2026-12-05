"""Does the Analyst know more than results-only ratings, and how close does it come to the bookmakers?

usage: evaluate.py [--from 2025-12] [--out research/analyst/evaluation.json]

Walk-forward by month: each month's games are predicted by a model trained only on earlier games,
for home / draw / away, scored by log loss (lower is better). Feature sets, each adding to the last:
  elo       the Elo difference alone
  ratings   Elo, goals for and against, rest and fixture load
  chances   plus shots, shots on target and the shot-quality estimate
  style     plus possession, passing, directness, crossing, pressing, fouls, tempo, formation,
            the pressing-against-build-up and attack-against-defence match-ups, line-up stability
The bookmakers' margin-free chances (DraftKings via ESPN, research/engine/odds.json) are scored on
the same games as a yardstick only; no model sees them.

Also checks the owner's idea directly: when a hard-pressing, high-tempo side meets a side that
presses little, does the pressing side do better than its rating says?"""
import json,math,os,sys
from collections import defaultdict
import numpy as np
import lightgbm as lgb

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
import features as F

ENGINE=os.path.join(HERE,"..","engine")
SETS={}
SETS["elo"]=["elo_diff"]
SETS["ratings"]=SETS["elo"]+[f"{p}_{k}" for p in "hda" for k in ("gf","ga")]+[f"{p}_{k}" for p in "ha" for k in ("rest","load14")]
SETS["chances"]=SETS["ratings"]+[f"{p}_{k}" for p in "hda" for k in ("xg_for","xg_against","shots_for","shots_against","sot_for","sot_against")]
SETS["style"]=SETS["chances"]+[f"{p}_{k}" for p in "hda" for k in ("poss","pass_acc","passes","direct","cross","press","fouls","cards","tempo")] \
    +[f"{p}_{k}" for p in "ha" for k in ("back3","two_up","lone","keep","press_vs_build","attack_vs_def")]+["shape_back3_v_back4"]
SETS["players"]=SETS["style"]+[f"{p}_{k}" for p in "ha" for k in ("pred_regulars","pred_att")]
SETS["lineup"]=SETS["players"]+[f"{p}_{k}" for p in "ha" for k in ("xi_ratio","att_ratio")]
PARAMS={"objective":"multiclass","num_class":3,"learning_rate":0.03,"num_leaves":15,"min_data_in_leaf":60,"feature_fraction":0.8,
        "bagging_fraction":0.8,"bagging_freq":1,"lambda_l2":5.0,"verbose":-1,"seed":7}
ROUNDS=350

def fair(o):
    """Margin-free home/draw/away from three prices (proportional)."""
    if not o or not all(o.get(k) for k in "HDA"): return None
    r=[1/o["H"],1/o["D"],1/o["A"]]; s=sum(r); return [x/s for x in r]

def outcome(m): return 0 if m["hs"]>m["as"] else 1 if m["hs"]==m["as"] else 2

def logloss(p,y): return -math.log(max(p[y],1e-12))

def dataset(matches,tactics,min_games=5):
    rows=[]
    for m,h,a in F.walk(matches,tactics):
        if h["n"]<min_games or a["n"]<min_games: continue
        rows.append((m,F.row(h,a),h,a))
    return rows

def matrix(rows,cols):
    return np.array([[np.nan if r[1].get(c) is None else r[1][c] for c in cols] for r in rows],dtype=float)

def run(rows,start,odds):
    months=sorted({r[0]["date"][:7] for r in rows if r[0]["date"][:7]>=start})
    preds={k:{} for k in SETS}
    for mo in months:
        train=[r for r in rows if r[0]["date"][:7]<mo]; test=[r for r in rows if r[0]["date"][:7]==mo]
        if len(train)<2000 or not test: continue
        y=np.array([outcome(r[0]) for r in train])
        for name,cols in SETS.items():
            model=lgb.train(PARAMS,lgb.Dataset(matrix(train,cols),y),ROUNDS)
            for r,p in zip(test,model.predict(matrix(test,cols))): preds[name][r[0]["id"]]=list(map(float,p))
    return months,preds

def score(rows,preds,odds,ids):
    out={}
    books=[("bookmakers",{i:fair(odds.get(i)) for i in ids})] if odds else []
    for name,pr in list(preds.items())+books:
        ll=[logloss(pr[r[0]["id"]],outcome(r[0])) for r in rows if r[0]["id"] in ids]
        hit=[int(np.argmax(pr[r[0]["id"]])==outcome(r[0])) for r in rows if r[0]["id"] in ids]
        out[name]={"games":len(ll),"log_loss":round(sum(ll)/len(ll),4),"hit_rate":round(sum(hit)/len(hit),4)}
    return out

def pressing_check(rows,preds):
    """Games where one side presses hard and the other little (top and bottom third of the pressing
    measure among sides with 8+ games of statistics): the pressing side's actual points per game
    against what the ratings-only model expected."""
    have=[r for r in rows if r[0]["id"] in preds["ratings"] and r[2]["press"] is not None and r[3]["press"] is not None and min(r[2]["ns"],r[3]["ns"])>=8]
    if not have: return None
    vals=sorted(v for r in have for v in (r[2]["press"],r[3]["press"])); lo=vals[len(vals)//3]; hi=vals[2*len(vals)//3]
    out=defaultdict(lambda:{"games":0,"points":0.0,"expected":0.0,"goals":0,"scored":0})
    for r in have:
        m=r[0]; p=preds["ratings"][m["id"]]
        for me,them,side in ((r[2],r[3],"home"),(r[3],r[2],"away")):
            if me["press"]<=lo and them["press"]>=hi:
                g=out[f"pressing side at {side}"]
                gf,ga=(m["hs"],m["as"]) if side=="home" else (m["as"],m["hs"])
                win,draw=(p[0],p[1]) if side=="home" else (p[2],p[1])
                g["games"]+=1; g["points"]+=3 if gf>ga else 1 if gf==ga else 0; g["expected"]+=3*win+draw; g["scored"]+=gf>0
    return {k:{"games":v["games"],"points_per_game":round(v["points"]/v["games"],3),"expected_per_game":round(v["expected"]/v["games"],3),
               "scored_in":round(v["scored"]/v["games"],3)} for k,v in out.items() if v["games"]}

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    start=arg("--from","2025-12"); out_path=arg("--out",os.path.join(HERE,"evaluation.json"))
    import history
    matches=history.matches_all(json.load(open(os.path.join(ENGINE,"matches.json"))))
    tactics=json.load(open(os.path.join(HERE,"tactics.json")))
    odds=json.load(open(os.path.join(ENGINE,"odds.json")))
    rows=dataset(matches,tactics)
    months,preds=run(rows,start,odds)
    ids_all=set(preds["style"])
    ids_book={i for i in ids_all if fair(odds.get(i))}
    res={"months":months,"all_games":score(rows,preds,{},ids_all),"priced_games":score(rows,preds,odds,ids_book),"pressing":pressing_check(rows,preds)}
    json.dump(res,open(out_path,"w"),indent=1)
    print(json.dumps(res,indent=1))

if __name__=="__main__":
    main()
