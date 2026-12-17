"""Expanding quarterly origins, four-hour result embargo. Replays never touch the live ledger."""
from datetime import timedelta
import numpy as np
from .features import build, archive, OUT, at, save, read, ROOT
from .engine import fit, predict, GROUPS

def folds(rows):
    for month in (1,4,7,10):
        start=at(f"2026-{month:02d}-01T00:00Z")
        end=at(f"2026-{month+3:02d}-01T00:00Z" if month<10 else "2027-01-01T00:00Z")
        train=[r for r in rows if at(r[0]["date"])+timedelta(hours=4)<=start]
        test=[r for r in rows if start<=at(r[0]["date"])<end]
        if test:
            yield train,test

def run():
    rows,_,audit=build(*archive(),OUT/"features.gz")
    print(audit,flush=True)
    result=[]
    for i,(train,test) in enumerate(folds(rows)):
        model=fit(train)
        scores=predict(model,test)
        print(i,len(train),len(test),model["selected"],model["weights"],flush=True)
        save(OUT/f"fold-{i}.gz",model)
        for name in GROUPS:
            scores["without_"+name]=predict(fit(train,name),test)["V5"]
            print(i,name,flush=True)
        for j,(m,x,y) in enumerate(test):
            result.append(dict(id=m["id"],kickoff=m["date"],league=m["league"],result=y,
                fold=i,train=len(train),method=model["selected"],fields=sorted(x),
                models={k:v[j].tolist() for k,v in scores.items()}))
        save(OUT/"replay.gz",dict(audit=audit,rows=result))
    print(len(result),flush=True)

if __name__=="__main__":
    run()
