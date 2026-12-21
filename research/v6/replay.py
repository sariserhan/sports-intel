"""Quarterly walk-forward, without market quotes or retrospective lineups."""
import numpy as np
from v5.features import archive, build, OUT, save
from v5.replay import folds
from v5.engine import losses
from v5.report import metrics
from sportsintel.blend import week_interval
from .engine import forecast


def draw_risk(p,y):
    # Evaluate a fixed warning level without altering 1X2 probabilities.
    p,y = np.array(p),np.array(y)
    flag = p[:,1]>=.30
    return dict(flagged=int(flag.sum()),draws=int(((y==1)&flag).sum()),
                precision=float((y[flag]==1).mean()) if flag.any() else None,
                recall=float(flag[y==1].mean()) if (y==1).any() else None)


def comparison(scores,y,weeks):
    y = np.array(y)
    result = {}
    for k,p in scores.items():
        diff = losses(scores["V6"],y)-losses(p,y)
        hit_diff = (np.argmax(scores["V6"],1)==y).astype(float)-(np.argmax(p,1)==y)
        result[k] = dict(**metrics(p,y),drawRisk=draw_risk(p,y),delta=float(diff.mean()),
                         accuracyInterval=week_interval(hit_diff,np.array(weeks),3000) if len(set(weeks))>=8 else None,
                         interval=week_interval(diff,np.array(weeks),3000) if len(set(weeks))>=8 else None)
    return result


def main():
    from v5.features import at
    rows,_,audit = build(*archive(),OUT/"features.gz")
    print(audit,flush=True)
    results,targets,weeks,quarters = {},[],[],[]
    for train,test in folds(rows):
        scores = forecast(train,test)
        y = [r[2] for r in test]
        for k,v in scores.items():
            results.setdefault(k,[]).extend(v)
        targets.extend(y)
        weeks.extend(at(m["date"]).strftime("%G-%V") for m,_,_ in test)
        q = dict(start=test[0][0]["date"],end=test[-1][0]["date"],n=len(y),train=len(train),
                 losses={k:float(losses(p,np.array(y)).mean()) for k,p in scores.items()})
        quarters.append(q)
        print(q,flush=True)
    report = comparison(results,targets,weeks)
    p = np.array(results["V6"])
    high = p.max(1)>=.65
    print([(k,d["accuracy"],d["logLoss"],d["interval"]) for k,d in report.items()])
    save(OUT.parent/"v6"/"results.json",dict(archive=audit["fingerprint"],quarters=quarters,models=report,
         highConfidence=metrics(p[high],np.array(targets)[high]) if high.any() else None))


if __name__=="__main__":
    main()
