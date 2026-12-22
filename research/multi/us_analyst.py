"""A price-free forecaster for American sports, the counterpart of the football Analyst: who wins,
from game data only, tested month by month against the bookmakers.

usage: us_analyst.py [--from 2025-11] [--out research/multi/us_analyst_eval.json]
       us_analyst.py --predict [--out research/out/us_analyst.json]   the coming 8 days' games, for the bettors

Each set adds to the last. The first three use only pregame information.
  elo        the Elo difference with the home edge (us_engine.py), the US engine's only strength
  ratings    plus a margin rating (points won by, adjusted for the opponent, learned game by game),
             each side's attack and defence (points scored and allowed against the opponents'
             average), and the margin over the last 10
  context    plus rest days, back-to-back nights, games in the last 7 days, each side's record at
             home or away this season, and the season so far
  players    diagnostic only. This game's box-score leaders are known after play, so this set is
             ineligible for pregame forecasts and for the agreement comparison.
Each month is predicted by a ridge logistic model per league fitted on all earlier games. On games
with a DraftKings money line it is scored against the bookmakers' margin-free chance (never an
input): how often each side's favourite won, log-loss, and how often the favourite won when the
two agree or disagree."""
import json,math,os,sys,datetime as dt
from collections import defaultdict,deque
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
from us_engine import SPORT,CARRY,fair2

# Points one margin-rating step moves per point of surprise, and the home edge in points, by sport.
MARGIN={"basketball":dict(k=0.06,hfa=2.5),"hockey":dict(k=0.05,hfa=0.25),"football":dict(k=0.08,hfa=2.0),"baseball":dict(k=0.02,hfa=0.2)}
SETS={}
SETS["elo"]=["elo"]
SETS["ratings"]=SETS["elo"]+["margin","att","dfn","last10"]
SETS["context"]=SETS["ratings"]+["rest","b2b_h","b2b_a","load","venue_rec","season_diff"]
SETS["players"]=SETS["context"]+["miss_h","miss_a"]
LEAGUES=["nba","nhl","nfl","college-football","mens-college-basketball"]
# Earlier games needed before a month is forecast; an NFL season has about 285.
MIN_TRAIN={"football":150}

def rows(games,players,upcoming=False):
    """One row per finished game once both sides have the sport's minimum games this season:
    (game, features, home won). State updates only after the row is made. With upcoming, also a
    row for each game not yet played (home won None). The two retrospective missing counts
    are unavailable before play and excluded from every forecast."""
    order=sorted(games,key=lambda g:g["date"])
    elo={}; mr={}; att={}; dfn={}; season_now={}; hist=defaultdict(list); margins=defaultdict(lambda:deque(maxlen=10))
    last={}; recent=defaultdict(lambda:deque(maxlen=10)); venue=defaultdict(lambda:[0,0]); avg=defaultdict(lambda:[0.0,0])
    usual=defaultdict(lambda:deque(maxlen=10))
    out=[]
    for g in order:
        lg=g["league"]; sp=SPORT[g["sport"]]; mp=MARGIN[g["sport"]]; s=g["season"]
        if season_now.get(lg)!=s:
            for d,base in ((elo,1500.0),(mr,0.0),(att,0.0),(dfn,0.0)):
                vals=[v for k,v in d.items() if k[0]==lg]; mean=sum(vals)/len(vals) if vals else base
                for k in [k for k in d if k[0]==lg]: d[k]=mean+CARRY*(d[k]-mean)
            season_now[lg]=s
        H,A=(lg,g["hid"]),(lg,g["aid"])
        for d,base in ((elo,1500.0),(mr,0.0),(att,0.0),(dfn,0.0)):
            d.setdefault(H,base); d.setdefault(A,base)
        h,a=hist[(lg,s,g["hid"])],hist[(lg,s,g["aid"])]
        when=dt.datetime.fromisoformat(g["date"].replace("Z","+00:00"))
        rest={k:min((when-last[k]).total_seconds()/86400,7.0) if k in last else 7.0 for k in (H,A)}
        load={k:sum(1 for t in recent[k] if (when-t).total_seconds()<7*86400) for k in (H,A)}
        neutral=bool(g.get("neutral"))
        done=g.get("hs") is not None and g.get("as") is not None
        pl=players.get(g["id"]) or {}
        ready=len(h)>=sp["min_games"] and len(a)>=sp["min_games"]
        if ready and ((done and g["hs"]!=g["as"]) or (upcoming and not done)):
            vh=venue[(lg,s,g["hid"],"home")]; va=venue[(lg,s,g["aid"],"away")]
            regular=lambda k:{p for p in set().union(*usual[k]) if sum(p in u for u in usual[k])>=5} if usual[k] else set()
            miss=lambda k,side:len(regular(k)-set(pl.get(side) or [])) if pl.get(side) else 0
            f={"elo":(elo[H]+(0 if neutral else sp["HFA"])-elo[A])/100,
               "margin":mr[H]-mr[A]+(0 if neutral else mp["hfa"]),
               "att":att[H]-att[A],"dfn":dfn[H]-dfn[A],
               "last10":(sum(margins[H])/len(margins[H]) if margins[H] else 0)-(sum(margins[A])/len(margins[A]) if margins[A] else 0),
               "rest":(rest[H]-rest[A])/7,
               "b2b_h":1.0 if sp["b2b"] and rest[H]<=1.2 else 0.0,"b2b_a":1.0 if sp["b2b"] and rest[A]<=1.2 else 0.0,
               "load":load[H]-load[A],
               "venue_rec":(vh[0]+1)/(vh[1]+2)-(va[0]+1)/(va[1]+2),
               "season_diff":sum(h)/len(h)-sum(a)/len(a),
               "miss_h":float(miss(H,"home")),"miss_a":float(miss(A,"away"))}
            out.append((g,f,(1 if g["hs"]>g["as"] else 0) if done else None))
        if not done: continue
        res=1.0 if g["hs"]>g["as"] else 0.0 if g["hs"]<g["as"] else 0.5
        h.append(res); a.append(1-res); last[H]=last[A]=when; recent[H].append(when); recent[A].append(when)
        venue[(lg,s,g["hid"],"home")][1]+=1; venue[(lg,s,g["aid"],"away")][1]+=1
        if res==1.0: venue[(lg,s,g["hid"],"home")][0]+=1
        elif res==0.0: venue[(lg,s,g["aid"],"away")][0]+=1
        edge=0 if neutral else sp["HFA"]
        exp=1/(1+10**(-(elo[H]+edge-elo[A])/400))
        step=sp["K"]*(1+math.log1p(abs(g["hs"]-g["as"])))*(res-exp); elo[H]+=step; elo[A]-=step
        # Margin rating: move toward the margin seen, against what the ratings expected.
        m=g["hs"]-g["as"]; surprise=m-(mr[H]-mr[A]+(0 if neutral else mp["hfa"]))
        mr[H]+=mp["k"]*surprise; mr[A]-=mp["k"]*surprise
        lavg=avg[lg]; mean_pts=lavg[0]/lavg[1] if lavg[1] else (g["hs"]+g["as"])/2
        for side,pts,opp in ((H,g["hs"],A),(A,g["as"],H)):
            exp_pts=mean_pts+att[side]-dfn[opp]
            att[side]+=mp["k"]*(pts-exp_pts); dfn[opp]+=mp["k"]*(exp_pts-pts)
        lavg[0]+=g["hs"]+g["as"]; lavg[1]+=2
        margins[H].append(m); margins[A].append(-m)
        if pl.get("home"): usual[H].append(frozenset(pl["home"]))
        if pl.get("away"): usual[A].append(frozenset(pl["away"]))
    return out

def logloss(p,y): p=min(max(p,1e-9),1-1e-9); return -math.log(p if y else 1-p)

def fit_predict(train, test, cols):
    """Use the same training-only transformation and ridge fit in replay and upcoming games."""
    def matrix(batch):
        return np.array([[r[1][c] for c in cols] for r in batch])

    x = matrix(train)
    scale = StandardScaler().fit(x)
    model = LogisticRegression(C=0.5, max_iter=2000)
    model.fit(scale.transform(x), np.array([r[2] for r in train]))
    return model.predict_proba(scale.transform(matrix(test)))[:, 1]

def walk(rs,start,min_train=300):
    months=sorted({g["date"][:7] for g,_,_ in rs if g["date"][:7]>=start})
    preds={k:{} for k in SETS}
    for mo in months:
        train=[r for r in rs if r[0]["date"][:7]<mo]; test=[r for r in rs if r[0]["date"][:7]==mo]
        if len(train)<min_train or not test: continue
        for name,cols in SETS.items():
            p=fit_predict(train,test,cols)
            for r,q in zip(test,p): preds[name][r[0]["id"]]=float(q)
    return months,preds

def score(rs,preds,odds):
    priced={g["id"]:fair2(odds[g["id"]]["H"],odds[g["id"]]["A"])[0] for g,_,_ in rs if (odds.get(g["id"]) or {}).get("H") and odds[g["id"]].get("A")}
    ids=[g["id"] for g,_,_ in rs if g["id"] in priced and all(g["id"] in p for p in preds.values())]
    y={g["id"]:won for g,_,won in rs}
    out={}
    for name,p in list(preds.items())+[("bookmakers",priced)]:
        out[name]={"games":len(ids),"favourite_won":round(sum((p[i]>=0.5)==bool(y[i]) for i in ids)/max(1,len(ids)),4),
                   "log_loss":round(sum(logloss(p[i],y[i]) for i in ids)/max(1,len(ids)),4)}
    # Agreement: the best price-free set against the bookmakers, overall and by the market's chance.
    best=min((k for k in SETS if k != "players"),key=lambda k:out[k]["log_loss"]) if ids else None
    bands=[(0.5,0.6),(0.6,0.7),(0.7,0.8),(0.8,0.9),(0.9,1.01)]
    agree=defaultdict(list); dis=defaultdict(list); dis_an=[]
    for i in ids:
        q=priced[i]; fav_home=q>=0.5; c=max(q,1-q); an_home=preds[best][i]>=0.5
        band=next(f"{round(b[0]*100)}-{min(100,round(b[1]*100))}%" for b in bands if b[0]<=c<b[1])
        right=fav_home==bool(y[i])
        (agree if an_home==fav_home else dis)[band].append(right)
        if an_home!=fav_home: dis_an.append(an_home==bool(y[i]))
    rate=lambda xs:{"games":len(xs),"favourite_won":round(sum(xs)/len(xs),4) if xs else None}
    out["agreement"]={"set":best,"agree_share":round(sum(len(v) for v in agree.values())/max(1,len(ids)),4),
                      "agree_all":rate([x for v in agree.values() for x in v]),"disagree_all":rate([x for v in dis.values() for x in v]),
                      "disagree_analyst_right":rate(dis_an),
                      "agree":{b:rate(agree[b]) for b in sorted(set(agree)|set(dis))},"disagree":{b:rate(dis[b]) for b in sorted(set(agree)|set(dis))}}
    return out

# The set each league forecasts with, from us_analyst_eval.json (lowest log-loss on unseen months,
# among those known before the game: "players" needs who played).
BEST={"nba":"ratings","mens-college-basketball":"context","college-football":"context","nhl":"elo","nfl":"elo"}
OUT=os.path.join(HERE,"..","out","us_analyst.json")

def predict(days=8,out_path=OUT):
    """Each league's coming games: the home side's chance to win, fitted on every finished game."""
    games=json.load(open(os.path.join(HERE,"games.json"))); players=json.load(open(os.path.join(HERE,"players.json")))
    now=dt.datetime.now(dt.timezone.utc); until=now+dt.timedelta(days=days)
    out={}
    for lg in LEAGUES:
        rs=rows([g for g in games if g["league"]==lg and g.get("stage")!="preseason"],players,upcoming=True)
        train=[r for r in rs if r[2] is not None]; todo=[r for r in rs if r[2] is None and now<dt.datetime.fromisoformat(r[0]["date"].replace("Z","+00:00"))<=until]
        if len(train)<MIN_TRAIN.get(rs[0][0]["sport"],300) if rs else True: continue
        if not todo: continue
        cols=SETS[BEST[lg]]
        p=fit_predict(train,todo,cols)
        for r,q in zip(todo,p): out[r[0]["id"]]={"league":lg,"kickoff":r[0]["date"],"home":r[0]["home"],"away":r[0]["away"],"p":round(float(q),4),"set":BEST[lg]}
    os.makedirs(os.path.dirname(out_path),exist_ok=True)
    json.dump({"built":now.strftime("%Y-%m-%dT%H:%MZ"),"games":out},open(out_path,"w"))
    print(f"US Analyst: {len(out)} coming games forecast")

def main():
    arg=lambda name,default:sys.argv[sys.argv.index(name)+1] if name in sys.argv else default
    if "--predict" in sys.argv: return predict(out_path=arg("--out",OUT))
    start=arg("--from","2025-11"); out_path=arg("--out",os.path.join(HERE,"us_analyst_eval.json"))
    games=json.load(open(os.path.join(HERE,"games.json"))); odds=json.load(open(os.path.join(HERE,"odds.json"))); players=json.load(open(os.path.join(HERE,"players.json")))
    res={"from":start,"leagues":{}}
    for lg in LEAGUES:
        rs=rows([g for g in games if g["league"]==lg and g.get("stage")!="preseason"],players)
        months,preds=walk(rs,start,MIN_TRAIN.get(rs[0][0]["sport"],300) if rs else 300)
        res["leagues"][lg]={"months":[m for m in months if any(r[0]["date"][:7]==m for r in rs)],"scores":score(rs,preds,odds)}
        s=res["leagues"][lg]["scores"]
        print(lg,{k:(v["games"],v["favourite_won"],v["log_loss"]) for k,v in s.items() if k!="agreement"},flush=True)
    json.dump(res,open(out_path,"w"),indent=1)

if __name__=="__main__": main()
