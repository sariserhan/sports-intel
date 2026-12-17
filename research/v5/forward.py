"""Pre-kickoff shadow inference. Commit only snapshots acknowledged by the site transaction."""
from datetime import datetime, timezone, timedelta
from collections import Counter
import sys
import numpy as np
from scipy.special import softmax
from model_v4 import correlated_leagues
from .features import read,save,OUT,ROOT,archive,build,at,VERSION,SEED
from .train import load
from .engine import norm,predict,PRIOR,explain
from .context import adjust,fit_context,signals as context_signals
from .report import summary,reliability,complete,compare

BOOKS={"betmgm","draftkings","fanduel","betrivers","espnbet","hardrockbet","ballybet","betparx","pinnacle"}
SIDES=("home","draw","away")


def prices(books,game,m,now):
    feed=books.get("soccer",{}).get(game["league"])
    if not feed or not 0 <= (now-at(feed["at"])).total_seconds() <= 21600:
        return {}
    events=[e for e in feed["events"] if at(e["commence"])==at(game["kickoff"]) and
            all(e[k].casefold()==m[k].casefold() for k in ("home","away"))]
    if len(events)!=1:
        return {}
    result={}
    for book,v in events[0]["books"].items():
        if book not in BOOKS or not v.get("at") or not 0 <= (now-at(v["at"])).total_seconds() <= 21600:
            continue
        odds=[v.get("h2h",{}).get(k) for k in SIDES]
        if all(isinstance(p,(int,float)) and np.isfinite(p) and p>1 for p in odds):
            result[book]=dict(at=v["at"],odds=odds,fair=norm(1/np.array(odds)).tolist())
    return result


def blend(core,market,sharp,past):
    # A separate live overlay. Its results never appear in price-free replay.
    sources={"core":core,"Market":market}
    if sharp:
        sources["Pinnacle"]=sharp
    losses={}
    for name in sources:
        delta=[np.log(r["models"]["core"][r["result"]]/r["models"][name][r["result"]])
               for r in past if name in r["models"]]
        prior={"core":.75,"Market":.2,"Pinnacle":.05}[name]
        losses[name]=np.log(prior)-np.clip(25*sum(delta)/(len(delta)+300),-2,2)
    weights=softmax(list(losses.values()))
    return norm(softmax(sum(w*np.log(norm(v)) for w,v in zip(weights,sources.values()))))


def value(p,market,quotes,blocked):
    offers=[]
    for b,q in quotes.items():
        if b=="pinnacle":
            continue
        for i,price in enumerate(q["odds"]):
            edge=float(price*p[i]-1)
            reasons=[]
            if blocked[i]:
                reasons.append("Held back")
            if not .02<=edge<=.25:
                reasons.append("Outside 2–25% edge range")
            offers.append(dict(book=b,side=SIDES[i],at=q["at"],price=price,probability=float(p[i]),
                               market=market[i],edge=edge,eligible=not reasons,reasons=reasons))
    return offers


def point(game,p,now,old):
    history=list(old.get("history",[]))
    changes=[]
    if history:
        prev=history[-1]
        if prev["confirmed"]!=game["confirmed"]:
            changes.append("Lineup status changed")
        if prev["market"]!=game["market"]:
            changes.append("Consensus moved")
        if np.max(abs(np.array(prev["probabilities"])-p))>1e-6:
            changes.append("Model distribution updated")
        if not changes:
            return history
    history.append(dict(issuedAt=now.isoformat(),probabilities=p.tolist(),market=game["market"],
                        confirmed=game["confirmed"],reasons=changes or ["Initial forecast"]))
    return history


def forward_metrics(past):
    result=summary(past)
    result["paired"]={k:compare([dict(r,models={k:r["models"][k],"V5":r["models"]["V5"]})
                                for r in past if k in r["models"]]) for k in ("V3","V4","Market","Pinnacle","Dixon-Coles")}
    returns=[r["return"] for r in past if "return" in r]
    clv=[r["clv"] for r in past if "clv" in r]
    if len(past)>=100:
        recent=sorted(past,key=lambda r:r["kickoff"])[-100:]
        delta=[np.log(r["models"]["Market"][r["result"]]/r["models"]["V5"][r["result"]]) for r in recent]
        if np.mean(delta)>.02:
            print("::warning::V5 trails consensus by more than 0.02 log loss over the latest 100 settlements.")
    result["value"]=dict(bets=len(returns),roi=sum(returns)/len(returns) if returns else None,
                         closingSamples=len(clv),clv=sum(clv)/len(clv) if clv else None)
    return result


def settle(ledger,source,now):
    for key,row in ledger.items():
        g=source.get(key)
        if not g or at(g["kickoff"])!=at(row["kickoff"]) or g.get("espn")!=row["id"]:
            continue
        if "result" in g and "result" not in row and at(row["kickoff"])<=now and at(g["settled"])<=now:
            row["result"]=g["result"]
            row["settled"]=at(g["settled"]).astimezone(timezone.utc).isoformat()
            if "bet" in row:
                b=row["bet"]
                i=SIDES.index(b["side"])
                row["return"]=b["price"]*int(i==row["result"])-1
                # Last independently timestamped observation within 30 minutes, never an input to an earlier forecast.
                if at(b["at"])<at(row["observed"]) and timedelta(0)<at(row["kickoff"])-at(row["observed"])<=timedelta(minutes=30):
                    row["clv"]=b["price"]*row["models"]["Market"][i]-1


def issue(g,m,x,scores,peer,old,past,quotes,now,correction=None,contributions=None):
    core=scores["V5"]
    market=norm(g["market"]).tolist()
    sharp=quotes.get("pinnacle",{}).get("fair")
    signals=context_signals(g,x,peer,sharp)
    pool=blend(core,market,sharp,past)
    p=adjust(pool,signals,correction)
    models={k:scores[k].tolist() for k in PRIOR}
    models.update(core=core.tolist(),Market=market,V5=p.tolist(),V3=g["v3"])
    if g.get("dixon"):
        models["Dixon-Coles"]=g["dixon"]
    if sharp:
        models["Pinnacle"]=sharp
    if peer:
        models["V4"]=peer["probabilities"]["V4"]
    rel=reliability(p,[models[k] for k in PRIOR]+[market],complete(x))
    warnings=[]
    if not g["confirmed"]:
        warnings.append("Projected XI")
    if rel["dataCompleteness"]<.65:
        warnings.append("Limited history")
    if rel["agreement"]<.6:
        warnings.append("Models disagree")
    if abs(p-market).max()>.1:
        warnings.append("Large market disagreement")
    if g.get("news") or g.get("absence"):
        warnings.append("Availability imbalance")
    if (now-at(g["observed"])).total_seconds()>21600:
        warnings.append("Stale market")
    hold=rel["confidence"]<.65 or bool(set(warnings)-{"Projected XI"}) or bool(g.get("v31",{}).get("held_back"))
    blocked=[hold or b for b in g["blocked"]]
    offers=value(p,market,quotes,blocked)
    available=sorted((o for o in offers if o["eligible"]),key=lambda o:-o["edge"])
    factors=[f"Elo gap {x['elo']:+.0f}",f"Expected total {x['expected_total']:.2f}",
             f"League draw rate {x['league_draw']:.1%}",f"Consensus gap {max(abs(p-market)):.1%}"]
    if contributions:
        side=int(p.argmax())
        factors.extend(f"LightGBM {SIDES[side]} margin · {k} {v:+.3f}" for k,v in contributions[side])
    history=point(g,p,now,old)
    public=dict(id=g["espn"],fixtureKey=g["key"],league=g["league"],competition=m["league"],sport="soccer",
        teams=[m["hid"],m["aid"]],home=m["home"],away=m["away"],kickoff=g["kickoff"],issuedAt=now.isoformat(),
        source="V5",status="experimental",confirmed=g["confirmed"],probabilities={"V5":p.tolist()},
        components=models,**rel,abstain=bool(blocked[int(p.argmax())]),warnings=warnings,factors=factors,
        market=dict(opening=g["opening"],current=market,observedAt=g["observed"],books=g["books"],
                    movement=(np.array(market)-g["opening"]).tolist(),pinnacle=sharp),history=history)
    private=dict(signals=signals,offers=offers,playerImpact=g.get("playerImpact"),lineupChanges=g.get("lineupChanges"))
    entry=dict(issued=now.isoformat(),signals=signals,id=g["espn"],kickoff=g["kickoff"],league=g["league"],models=models,history=history,
               observed=g["observed"],**rel)
    entry["models"]=dict(models,pool=pool.tolist())
    if old.get("bet") or available:
        entry["bet"]=old.get("bet") or available[0]
    return public,private,entry


def commit():
    receipt=read(OUT/"receipt.json",{})
    pending=read(OUT/"pending.gz",{})
    if not receipt or pending.get("generatedAt")!=receipt.get("generatedAt"):
        return
    ledger=read(OUT/"ledger.gz",{})
    for k in receipt["keys"]:
        if k in pending["rows"] and at(receipt["builtAt"])<at(pending["rows"][k]["kickoff"]):
            ledger[k]=pending["rows"][k]
    save(OUT/"ledger.gz",ledger)


def run():
    model=load()
    if not model:
        raise ValueError("train V5 before issuing forecasts")
    now=datetime.now(timezone.utc)
    source=read(OUT.parent/"v3-shadow.json")["games"]
    ledger=read(OUT/"ledger.gz",{})
    settle(ledger,source,now)
    save(OUT/"ledger.gz",ledger)
    past=[r for r in ledger.values() if "result" in r]
    perf=forward_metrics(past)
    matches,tactics=archive()
    _,state,audit=build(matches,tactics,OUT/"features.gz",now)
    byid={m["id"]:m for m in matches}
    books=read(OUT.parent/"books.json",{})
    v4={g["id"]:g for g in read(OUT.parent/"v4-site.json",{}).get("games",[])}
    contexts=read(OUT.parent/"v4-ledger.json",{})
    inputs=[]
    for g in source.values():
        m=byid.get(g.get("espn"))
        if not m or "result" in g or m.get("hs") is not None or at(m["date"])!=at(g["kickoff"]):
            continue
        if not (at(model["through"])+timedelta(hours=4)<now<at(g["kickoff"]) and
                now-timedelta(minutes=30)<=at(g["issued"])<=now and
                now-timedelta(hours=36)<=at(g["observed"])<=at(g["issued"]) and at(g["analyst_at"])<=at(g["issued"])):
            continue
        t=tactics.get(m["id"],{})
        if t.get("observed") and at(t["observed"])>now:
            continue
        x=state.features(m,t if g["confirmed"] else None)
        if x:
            inputs.append((m,x,g))
    scores=predict(model,inputs) if inputs else {}
    now=datetime.now(timezone.utc)
    correction=fit_context(past)
    contributions=explain(model["base"],inputs) if inputs else []
    games,details,updates=[],{},{}
    for i,(m,x,g) in enumerate(inputs):
        if at(g["kickoff"])<=now:
            continue
        peer=v4.get(m["id"])
        if peer and (peer["fixtureKey"]!=g["key"] or at(peer["kickoff"])!=at(g["kickoff"]) or
                     not now-timedelta(minutes=30)<=at(peer["issuedAt"])<=now):
            peer=None
        if peer:
            peer["context"]=contexts.get(g["key"],{}).get("last",{}).get("context",{})
        old=ledger.get(g["key"],{})
        if old and (old["kickoff"]!=g["kickoff"] or old["id"]!=g["espn"]):
            old={}
        public,private,entry=issue(g,m,x,{k:a[i] for k,a in scores.items()},peer,old,past,prices(books,g,m,now),now,correction,contributions[i])
        games.append(public)
        details[g["espn"]]=private
        updates[g["key"]]=entry
    pairs=correlated_leagues([dict(r,models={"v4":r["models"]["V5"]}) for r in past])
    replay=read(ROOT.parent/"docs/v5-results.json",{})
    coverage=dict(issued=len(games),candidates=sum("result" not in g and at(g["kickoff"])>now for g in source.values()),
                  settled=len(past),confirmed=sum(g["confirmed"] for g in games),pinnacle=sum(bool(g["market"]["pinnacle"]) for g in games))
    coverage.update(Counter("signal_"+k for d in details.values() for k in d["signals"]))
    coverage["contextFit"]=int(correction is not None)
    payload=dict(version=1,model="V5",status="experimental",generatedAt=now.isoformat(),games=games,
        performance=dict(forward=perf, replay={k:replay[k] for k in ("models","comparison","leagues","bands","trend") if k in replay}),
        calibration=dict(method=model["selected"],validation=model["loss"]),coverage=coverage,
        training=dict(version=VERSION,fingerprint=model["fingerprint"],through=model["through"],seed=SEED),
        correlatedLeagues=sorted(sorted(pair) for pair in pairs))
    save(OUT/"pending.gz",dict(generatedAt=now.isoformat(),rows=updates))
    save(OUT/"site.json",dict(payload=payload,details=details))
    print("V5 experimental",coverage,"reused rows",audit["reused"])


if __name__=="__main__":
    commit() if "--commit" in sys.argv else run()
