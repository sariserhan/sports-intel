"""Winner picks for American sports in a kickoff window, with hold-backs.

usage: us_picks.py FROM TO [--min 0.50]   (dates as YYYY-MM-DD, UTC)

Chance: weights.json per league (bookmakers only unless a fitted setting beat them on unseen
months). The pick is the side with the higher chance, if it reaches --min.

Held back when the backed side
  has lost its last 3 games this season,
  is cold: won 1 or none of its last 5,
  meets a side that won all of its last 5, or
  has a key player listed Out or Doubtful. A key player is one who was among the side's
  most-used players (us_games.most_used) in at least half of its last 10 games this season.
The opponent's missing key players are shown, not counted.

Settling: money lines include overtime and shootouts. An NFL tie is a push at most bookmakers;
it is reported as a tie, not a loss. Playoff games are marked."""
import json,os,sys,concurrent.futures as cf
from collections import Counter,defaultdict
HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0,HERE)
from us_engine import features,fair2,predict,SPORT
from us_games import LEAGUES,summary,prices,absences

KEY_SHARE=0.5; KEY_GAMES=10

def key_players(games,used):
    """(league, season, team id) -> {player} from each side's last KEY_GAMES finished games."""
    seen=defaultdict(list)
    for g in sorted(games,key=lambda g:g["date"]):
        u=used.get(g["id"])
        if g.get("hs") is None or not u: continue
        for side,t in (("home",g["hid"]),("away",g["aid"])): seen[(g["league"],g["season"],t)].append(u.get(side) or [])
    out={}
    for k,lists in seen.items():
        last=lists[-KEY_GAMES:]; c=Counter(p for l in last for p in l)
        out[k]={p for p,n in c.items() if len(last)>=3 and n>=KEY_SHARE*len(last)}
    return out

def build(start,end,floor=0.50):
    at=lambda f:os.path.join(HERE,f)
    games=json.load(open(at("games.json"))); used=json.load(open(at("players.json"))) if os.path.exists(at("players.json")) else {}
    W=json.load(open(at("weights.json")))["leagues"] if os.path.exists(at("weights.json")) else {}
    window=lambda g:g.get("hs") is None and start<=g["date"][:10]<=end
    feats={g["id"]:(f,c) for g,f,c in features(games) if window(g)}
    due=sorted((g for g in games if window(g) and g["state"]=="pre"),key=lambda g:g["date"])
    with cf.ThreadPoolExecutor(8) as ex: sums=list(ex.map(summary,due))
    keys=key_players(games,used)
    picks,held,unpriced=[],[],[]
    for g,s in zip(due,sums):
        o=prices(s); f,c=feats.get(g["id"],(None,None))
        base={"id":g["id"],"sport":g["sport"],"competition":g["league"],"kind":"playoff" if g.get("playoff") else "league","stage":g.get("stage"),
              "kickoff":g["date"],"home":g["home"],"away":g["away"],
              "rank":None if not c or not c["rank"] else dict(zip(("home","away","of"),c["rank"]))}
        if not o: unpriced.append(base); continue
        q=fair2(o["H"],o["A"])[0]; w=W.get(g["league"],{"setting":"bookmakers only","features":[],"theta":[1.0,0.0]})
        if f is not None and w["setting"]!="bookmakers only": ph=predict(w["theta"],f,q,w["features"]); source="engine"
        else: ph=q; source="bookmakers"
        side,p=("home",ph) if ph>=0.5 else ("away",1-ph)
        if p<floor: continue
        other="away" if side=="home" else "home"
        out=absences(s); team={"home":g["hid"],"away":g["aid"]}
        key={v:keys.get((g["league"],g["season"],team[v]),set()) for v in team}
        missing={v:[f"{n} ({st})" for n,st in out[v] if n in key[v]] for v in team}
        form=c["form"] if c else {"home":None,"away":None}; run=c["run"] if c else {"home":0,"away":0}
        mine,theirs=form[side],form[other]
        why=[w_ for w_,hit in (("backed side lost its last 3",run[side]<=-3),
                               ("backed side cold",mine and len(mine)==5 and mine.count("W")<=1),
                               ("opponent won its last 5",theirs and len(theirs)==5 and theirs.count("W")==5),
                               ("key player out: "+", ".join(missing[side]),bool(missing[side]))) if hit]
        t5=c and c["rank"] and (lambda rh,ra,n:(rh<=5 and ra>n-5) if side=="home" else (ra<=5 and rh>n-5))(*c["rank"])
        leg={**base,"pick":(g["home"] if side=="home" else g["away"])+" to win","side":side,"chance":round(p,3),"chance_from":source,
             "price":round(o["H" if side=="home" else "A"],2),"spread":o.get("spread"),"form":form,"top5_v_bottom5":bool(t5),
             "key_out":missing,"rest_days":None if not c else {k:round(v,1) for k,v in c["rest"].items()}}
        (held if why else picks).append({**leg,"held_because":why} if why else leg)
    picks.sort(key=lambda l:-l["chance"])
    return {"window":[start,end],"min":floor,"games":len(due),"priced":len(due)-len(unpriced),
            "expected_wins":round(sum(l["chance"] for l in picks),1),"picks":picks,"held_back":held,"unpriced":unpriced}

if __name__=="__main__":
    floor=float(sys.argv[sys.argv.index("--min")+1]) if "--min" in sys.argv else 0.50
    json.dump(build(sys.argv[1],sys.argv[2],floor),sys.stdout,indent=1,ensure_ascii=False)
