"""Only the isolated, experimental V5 pointer can change."""
import os
import sys
from datetime import datetime,timezone,timedelta
import numpy as np
from .features import archive,build,OUT,at,digest,read,save
from .engine import fit,predict,losses,VERSION,SEED


def load(root=OUT):
    pointer=read(root/"active.json")
    if not pointer:
        return None
    artifact=read(root/(pointer["id"]+".gz"))
    if not artifact or digest(artifact)!=pointer["id"] or artifact["version"]!=VERSION:
        raise ValueError("corrupt or incompatible V5 artifact")
    return artifact


def rollback(root=OUT):
    p=read(root/"active.json")
    if not p or not p.get("previous"):
        raise ValueError("no previous V5")
    previous=read(root/(p["previous"]+".gz"))
    if not previous or digest(previous)!=p["previous"] or previous["version"]!=VERSION:
        raise ValueError("invalid rollback target")
    save(root/"active.json",dict(id=p["previous"],previous=p["id"]))


def train(rows,audit,root=OUT):
    old=load(root)
    if old and old["dataset"]==audit["fingerprint"]:
        return "unchanged"
    if len(rows)<4000:
        raise ValueError("insufficient training history")
    split=at(rows[-1000][0]["date"])
    train_rows=[r for r in rows if at(r[0]["date"])+timedelta(hours=4)<=split]
    val=rows[-1000:]
    candidate=fit(train_rows)
    preds=predict(candidate,val)
    y=np.array([r[2] for r in val])
    score=float(losses(preds["V5"],y).mean())
    benchmark=float(losses(preds["baseline"],y).mean())
    paired=[r for r in val if old and at(r[0]["date"])>at(old["through"])+timedelta(hours=4)]
    prior=None
    degraded=False
    if len(paired)>=200:
        target=np.array([r[2] for r in paired])
        prior=float(losses(predict(old,paired)["V5"],target).mean())
        degraded=float(losses(preds["V5"][-len(paired):],target).mean())>prior+.005
    drift=abs(np.mean([abs(r[1]["elo"]) for r in val])-np.mean([abs(r[1]["elo"]) for r in train_rows]))/max(1,np.std([abs(r[1]["elo"]) for r in train_rows]))
    accepted=bool(score<benchmark and not degraded and drift<.75 and (not old or len(paired)>=200))
    log=dict(date=datetime.now(timezone.utc).isoformat(),version=VERSION,seed=SEED,dataset=audit["fingerprint"],
             validation=score,baseline=benchmark,previous=prior,paired=len(paired),drift=float(drift),accepted=accepted)
    if accepted:
        # Preserve exactly the evaluated candidate, never silently refit on its acceptance sample.
        candidate.update(dataset=audit["fingerprint"],validation=log)
        key=digest(candidate)
        save(root/(key+".gz"),candidate)
        save(root/"active.json",dict(id=key,previous=read(root/"active.json",{}).get("id")))
    save(root/"training.json",(read(root/"training.json",[])+[log])[-100:])
    return log


def main():
    if "--rollback" in sys.argv:
        rollback()
        return
    now=datetime.now(timezone.utc)
    if "--auto" in sys.argv:
        last=read(OUT/"training.json",[])
        if last and now-at(last[-1]["date"])<timedelta(days=max(1,int(os.getenv("V5_RETRAIN_DAYS","30")))):
            return
    rows,_,audit=build(*archive(),OUT/"features.gz",now)
    print(train(rows,audit))


if __name__=="__main__":
    main()
