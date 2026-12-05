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
import impact as I

ENGINE=os.path.join(HERE,"..","engine")
SETS={}
SETS["elo"]=["elo_diff"]
SETS["ratings"]=SETS["elo"]+[f"{p}_{k}" for p in "hda" for k in ("gf","ga")]+[f"{p}_{k}" for p in "ha" for k in ("rest","load14")]
SETS["chances"]=SETS["ratings"]+[f"{p}_{k}" for p in "hda" for k in ("xg_for","xg_against","shots_for","shots_against","sot_for","sot_against")]
SETS["style"]=SETS["chances"]+[f"{p}_{k}" for p in "hda" for k in ("poss","pass_acc","passes","direct","cross","press","fouls","cards","tempo")] \
    +[f"{p}_{k}" for p in "ha" for k in ("back3","two_up","lone","keep","press_vs_build","attack_vs_def")]+["shape_back3_v_back4"]
SETS["players"]=SETS["style"]+[f"{p}_{k}" for p in "ha" for k in ("pred_regulars","pred_att")]
SETS["lineup"]=SETS["players"]+[f"{p}_{k}" for p in "ha" for k in ("xi_ratio","att_ratio")]
# Players' impact on chances made and allowed (impact.py), the league and the table.
SETS["impact"]=SETS["players"]+[f"{p}_{k}" for p in "ha" for k in ("imp_att","imp_def","imp")]+["d_imp"]
SETS["context"]=SETS["impact"]+["comp","league_home"]+[f"{p}_{k}" for p in "ha" for k in ("rank","ppg","gap_top","gap_drop","progress")]
SETS["confirmed"]=SETS["context"]+[f"{p}_{k}" for p in "ha" for k in ("xi_ratio","att_ratio","xi_imp","imp_drop")]
# The money test: the bookmakers' margin-free chances as inputs, alone ("market", which can only
# recalibrate them) and with everything the Analyst knows ("blend"). If the blend beats the market,
# the Analyst sees something the price does not. Trained and scored on priced games only.
MARKET=["bk_h","bk_d","bk_a"]
# Blends start from the bookmakers' chances (LightGBM's initial score) and learn only corrections
# from the Analyst's inputs, slowly and with large leaves, so they can do no worse than the price
# unless the corrections are noise.
SETS["blend_early"]=SETS["context"]+MARKET
SETS["blend"]=SETS["confirmed"]+MARKET
# The same against DraftKings' opening price: what an early bettor faces, before team news.
OPEN=["op_h","op_d","op_a"]
SETS["blend_open"]=SETS["context"]+OPEN
BLEND={"objective":"multiclass","num_class":3,"learning_rate":0.01,"num_leaves":7,"min_data_in_leaf":300,"feature_fraction":0.7,
       "bagging_fraction":0.8,"bagging_freq":1,"lambda_l2":20.0,"verbose":-1,"seed":7}
BLEND_ROUNDS=150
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

def add_impact(rows,matches,tactics,first="2023-10"):
    """Each game's players' impact from a fit on the games before its month (one fit a month):
    the expected eleven's (imp_att, imp_def, imp) and the actual eleven's (xi_imp, imp_drop)."""
    months=sorted({r[0]["date"][:7] for r in rows if r[0]["date"][:7]>=first})
    by={}
    for r in rows: by.setdefault(r[0]["date"][:7],[]).append(r)
    for mo in months:
        ratings=I.fit(matches,tactics,mo+"-01")
        for m,f,h,a in by.get(mo,[]):
            for p,x in (("h",h),("a",a)):
                if not x.get("pred_xi"): continue
                at,de=I.side_strength(ratings,x["pred_xi"])
                f[f"{p}_imp_att"]=at; f[f"{p}_imp_def"]=de; f[f"{p}_imp"]=at-de
                if x.get("xi_ids"):
                    xa,xd=I.side_strength(ratings,x["xi_ids"]); f[f"{p}_xi_imp"]=xa-xd; f[f"{p}_imp_drop"]=(xa-xd)-(at-de)
            if f.get("h_imp") is not None and f.get("a_imp") is not None: f["d_imp"]=f["h_imp"]-f["a_imp"]

def matrix(rows,cols):
    return np.array([[np.nan if r[1].get(c) is None else r[1][c] for c in cols] for r in rows],dtype=float)

def run(rows,start,odds):
    months=sorted({r[0]["date"][:7] for r in rows if r[0]["date"][:7]>=start})
    preds={k:{} for k in SETS}
    for mo in months:
        train=[r for r in rows if r[0]["date"][:7]<mo]; test=[r for r in rows if r[0]["date"][:7]==mo]
        if len(train)<2000 or not test: continue
        for name,cols in SETS.items():
            tr,te=train,test
            need=next((c for c in ("bk_h","op_h") if c in cols),None)
            if need:
                tr=[r for r in train if r[1].get(need) is not None]; te=[r for r in test if r[1].get(need) is not None]
                if len(tr)<2000 or not te: continue
            y=np.array([outcome(r[0]) for r in tr])
            if name.startswith("blend"):
                b=OPEN if "op_h" in cols else MARKET
                base=lambda rs:np.log(np.array([[r[1][k] for k in b] for r in rs]))
                feats=[c for c in cols if c not in MARKET and c not in OPEN]
                model=lgb.train(BLEND,lgb.Dataset(matrix(tr,feats),y,init_score=base(tr)),BLEND_ROUNDS)
                raw=model.predict(matrix(te,feats),raw_score=True)+base(te)
                pr=np.exp(raw-raw.max(axis=1,keepdims=True)); pr/=pr.sum(axis=1,keepdims=True)
            else:
                model=lgb.train(PARAMS,lgb.Dataset(matrix(tr,cols),y),ROUNDS); pr=model.predict(matrix(te,cols))
            for r,p in zip(te,pr): preds[name][r[0]["id"]]=list(map(float,p))
    return months,preds

def score(rows,preds,odds,ids):
    out={}
    books=[("bookmakers",{i:fair(odds.get(i)) for i in ids})] if odds else []
    for name,pr in list(preds.items())+books:
        mine=[r for r in rows if r[0]["id"] in ids and pr.get(r[0]["id"])]
        if not mine: continue
        ll=[logloss(pr[r[0]["id"]],outcome(r[0])) for r in mine]
        hit=[int(np.argmax(pr[r[0]["id"]])==outcome(r[0])) for r in mine]
        out[name]={"games":len(ll),"log_loss":round(sum(ll)/len(ll),4),"hit_rate":round(sum(hit)/len(hit),4)}
    return out

def early_bets(rows,preds,odds,edges=(0.02,0.04,0.06)):
    """Bets an early bettor would make: an outcome whose Analyst-adjusted chance (blend_open) times
    DraftKings' opening price (with its margin) beats 1 by the edge. For each: how often the price
    then moved our way by kickoff (closing chance above the opening one), the average move, and the
    profit at the opening price on results. Against the closing price this is closing-line value."""
    pr=preds.get("blend_open") or {}
    out={}
    for edge in edges:
        bets=[]
        for r in rows:
            i=r[0]["id"]
            if i not in pr: continue
            o=odds.get(i) or {}; op=o.get("open") or {}
            fo=fair(op); fc=fair(o)
            if not fo or not fc: continue
            y=outcome(r[0])
            for k,key in enumerate("HDA"):
                price=op[key]
                if pr[i][k]*price-1>=edge:
                    bets.append({"move":fc[k]-fo[k],"won":y==k,"price":price,"clv":price*fc[k]-1})
        if bets:
            out[f"edge {edge:.0%}+"]={"bets":len(bets),"moved_our_way":round(sum(b["move"]>0 for b in bets)/len(bets),3),
                "avg_move":round(sum(b["move"] for b in bets)/len(bets),4),"avg_clv":round(sum(b["clv"] for b in bets)/len(bets),4),
                "won":sum(b["won"] for b in bets),"roi":round(sum((b["price"]-1) if b["won"] else -1 for b in bets)/len(bets),4)}
    return out

def pressing_check(rows,preds):
    """Games where one side presses hard and the other little (top and bottom third of the pressing
    measure among sides with 8+ games of statistics): the pressing side's actual points per game
    against what the ratings-only model expected."""
    if "ratings" not in preds: return None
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
    if "--sets" in sys.argv:
        keep=arg("--sets","").split(",")
        for k in list(SETS):
            if k not in keep: del SETS[k]
    import history
    matches=history.matches_all(json.load(open(os.path.join(ENGINE,"matches.json"))))
    tactics=json.load(open(os.path.join(HERE,"tactics.json")))
    odds=json.load(open(os.path.join(ENGINE,"odds.json")))
    rows=dataset(matches,tactics)
    add_impact(rows,matches,tactics)
    for r in rows:
        fp=fair(odds.get(r[0]["id"]))
        if fp: r[1]["bk_h"],r[1]["bk_d"],r[1]["bk_a"]=fp
        o=(odds.get(r[0]["id"]) or {}).get("open") or {}
        fo=fair(o)
        if fo and fp: r[1]["op_h"],r[1]["op_d"],r[1]["op_a"]=fo
    months,preds=run(rows,start,odds)
    ids_all=set(preds.get("style") or preds.get("confirmed") or next(iter(preds.values())))
    ids_book={i for i in ids_all if fair(odds.get(i)) and i in preds.get("blend",ids_all)}
    res={"months":months,"all_games":score(rows,{k:v for k,v in preds.items() if not k.startswith("blend")},{},ids_all),"priced_games":score(rows,preds,odds,ids_book),"pressing":pressing_check(rows,preds),"early_bets":early_bets(rows,preds,odds)}
    op_ids={i for i in preds.get("blend_open",{})}
    if op_ids:
        opens={i:fair((odds.get(i) or {}).get("open")) for i in op_ids}
        ll=lambda ps:round(sum(logloss(ps[r[0]["id"]],outcome(r[0])) for r in rows if r[0]["id"] in op_ids)/len(op_ids),4)
        closes={i:fair(odds.get(i)) for i in op_ids}
        res["opening_games"]={"games":len(op_ids),"opening_price":ll(opens),"blend_open":ll(preds["blend_open"]),"closing_price":ll(closes),
                              **({"analyst":ll(preds["context"])} if "context" in preds and op_ids<=set(preds["context"]) else {})}
    json.dump(res,open(out_path,"w"),indent=1)
    print(json.dumps(res,indent=1))

if __name__=="__main__":
    main()
