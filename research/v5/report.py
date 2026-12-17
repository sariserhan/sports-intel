"""All paired comparisons use the same fixture IDs and outcome labels."""
from collections import Counter
from datetime import datetime
import numpy as np
from sportsintel.blend import week_interval
from .features import OUT, ROOT, read, save
from .engine import norm, losses, GROUPS, PRIOR


def reliability(p,peers,completeness):
    p = norm(p)
    agree = float(np.mean([np.argmax(q)==p.argmax() for q in peers]))
    spread = float(np.std(peers,axis=0).max())
    entropy = -float(p@np.log(p))/np.log(3)
    confidence = float(np.clip(.45*completeness+.35*agree+.2*(1-entropy)-spread,0,1))
    return dict(confidence=confidence,agreement=agree,uncertainty=spread,dataCompleteness=completeness,
                reliability="high" if confidence>=.72 else "medium" if confidence>=.55 else "low")


def complete(fields):
    return sum(p+"_"+k in fields for p in "ha" for k in
               ("rest","attack","keeper","ppg","schedule","proxy_xg","minutes14","chemistry","press","venue_for"))/20


def metrics(p,y):
    p=norm(p)
    y=np.asarray(y)
    pred=p.argmax(1)
    hits=pred==y
    curve=[]
    for b in range(3,10):
        mask=np.minimum(9,(p.max(1)*10).astype(int))==b
        if mask.any():
            curve.append(dict(n=int(mask.sum()),expected=float(p[mask].max(1).mean()),actual=float(hits[mask].mean())))
    return dict(n=len(y),drawBrier=float(np.square(p[:,1]-(y==1)).mean()),drawPicks=int((pred==1).sum()),
                drawFrequency=float((y==1).mean()),meanDraw=float(p[:,1].mean()),accuracy=float(hits.mean()),logLoss=float(losses(p,y).mean()),
                brier=float(np.square(p-np.eye(3)[y]).sum(1).mean()),
                ece=sum(c["n"]*abs(c["expected"]-c["actual"]) for c in curve)/len(y),
                recall=[float(hits[y==i].mean()) if (y==i).any() else None for i in range(3)],curve=curve)


def compare(rows):
    if not rows:
        return {}
    y=np.array([r["result"] for r in rows])
    weeks=np.array([datetime.fromisoformat(r["kickoff"]).strftime("%G-%V") for r in rows])
    base=losses([r["models"]["V5"] for r in rows],y)
    out={}
    for k in sorted(set.intersection(*(set(r["models"]) for r in rows))):
        p=norm([r["models"][k] for r in rows])
        diff=base-losses(p,y)
        out[k]=dict(**metrics(p,y),delta=float(diff.mean()),interval=week_interval(diff,weeks,2000))
    return out


def grouped(rows,key):
    return {k:metrics([r["models"]["V5"] for r in rows if key(r)==k],
                      [r["result"] for r in rows if key(r)==k]) for k in sorted(set(map(key,rows)))}


def summary(rows):
    for r in rows:
        if "reliability" not in r:
            r.update(reliability(r["models"]["V5"],[r["models"][k] for k in PRIOR],complete(r["fields"])))
    return dict(models=compare(rows),leagues=grouped(rows,lambda r:r["league"]),
                bands=grouped(rows,lambda r:r["reliability"]),trend=grouped(rows,lambda r:r["kickoff"][:7]))


def report():
    data=read(OUT/"replay.gz")
    rows=data["rows"]
    archived=read(ROOT/"out/v4-replay.json")
    old={r["key"]:r for r in archived}
    assert len(old)==len(archived)
    pairs=[]
    for r in rows:
        v=old.get(r["id"])
        if v and all(v[k]==r[k] for k in ["kickoff","league","result"]):
            pairs.append(dict(r,models={"V5":r["models"]["V5"],**{"V4-tree-"+k:p for k,p in v["models"].items()}}))
    result=summary(rows)
    # The single archived book has no observation times. A separate descriptive
    # benchmark only, never a training feature, executable quote or consensus.
    odds=read(ROOT/"engine/odds.json",{})
    reference=[]
    for r in rows:
        price=odds.get(r["id"]) or {}
        values=[price.get(k) for k in ("H","D","A")]
        if all(isinstance(x,(int,float)) and x>1 and np.isfinite(x) for x in values):
            reference.append(dict(r,models={"V5":r["models"]["V5"],"untimedBook":norm(1/np.array(values)).tolist()}))
    result["untimedReference"]=compare(reference)
    weeks=np.array([datetime.fromisoformat(r["kickoff"]).strftime("%G-%V") for r in rows])
    result["accuracyInterval"]=week_interval(np.array([int(np.argmax(r["models"]["V5"])==r["result"]) for r in rows]),weeks,3000)
    fields=Counter(k for r in rows for k in r["fields"])
    result.update(coverage=dict(original=len(old),originalLeagues=len({v["league"] for v in archived}),
                  paired=len(pairs),excluded=len(old)-len(pairs),eligible=len(rows),fields=dict(fields)),
                  comparison=compare(pairs),audit=data["audit"],
                  folds=[dict(train=r["train"],method=r["method"],n=sum(v["fold"]==i for v in rows))
                         for i,r in sorted({r["fold"]:r for r in rows}.items())])
    save(OUT/"validation.json",result)
    save(ROOT.parent/"docs"/"v5-results.json",result)
    print({k:(v["n"],v["accuracy"],v["logLoss"]) for k,v in result["models"].items()})


if __name__=="__main__":
    report()
