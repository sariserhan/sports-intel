import os,sys,random
sys.path.insert(0,os.path.join(os.path.dirname(__file__),"..","multi"))
import football_models as fm

def season(league,start_year,teams,strength,rng,played_until="2026-12-01"):
    """A double round-robin over the year; stronger teams score more."""
    out=[];n=0
    for month in range(1,13):
        for h in teams:
            for a in teams:
                if h==a or rng.random()>0.18: continue
                date=f"{start_year}-{month:02d}-{rng.randint(1,28):02d}T15:00Z"; n+=1
                done=date<played_until
                hs=sum(rng.random()<0.15*strength[h] for _ in range(10)) if done else None
                as_=sum(rng.random()<0.12*strength[a] for _ in range(10)) if done else None
                out.append({"id":f"{league}-{start_year}-{n}","league":league,"season":start_year,"date":date,"state":"post" if done else "pre",
                            "hid":h,"aid":a,"hs":hs,"as":as_,"home":h,"away":a})
    return out

def test_the_stronger_side_is_favoured_and_cups_get_nothing():
    rng=random.Random(3)
    teams=[f"t{i}" for i in range(12)]
    strength={t:0.5+i/8 for i,t in enumerate(teams)}
    m=season("eng.2",2025,teams,strength,rng)+season("eng.2",2026,teams,strength,rng)
    m.append({"id":"next","league":"eng.2","season":2026,"date":"2026-12-20T15:00Z","state":"pre","hid":"t11","aid":"t0","hs":None,"as":None})
    m.append({"id":"cup","league":"eng.fa","season":2026,"date":"2026-12-20T15:00Z","state":"pre","hid":"t11","aid":"t0","hs":None,"as":None})
    out=fm.forecasts(m,["next","cup"],"2026-12-10T00:00Z")
    assert "cup" not in out
    r,g=out["next"]["rating"],out["next"]["goals"]
    assert abs(sum(r)-1)<1e-3 and abs(sum(g)-1)<1e-3
    assert r[0]>r[2] and g[0]>g[2]

def test_results_after_now_are_not_used():
    rng=random.Random(5)
    teams=[f"t{i}" for i in range(10)]
    strength={t:1.0 for t in teams}
    m=season("ita.2",2025,teams,strength,rng)+season("ita.2",2026,teams,strength,rng)
    m.append({"id":"next","league":"ita.2","season":2026,"date":"2026-12-20T15:00Z","state":"pre","hid":"t1","aid":"t2","hs":None,"as":None})
    before=fm.forecasts(m,["next"],"2026-06-01T00:00Z")
    late=[dict(x,hs=9,**{"as":0}) if x["date"]>="2026-06-01" and x["hid"]=="t1" and x["state"]=="post" else x for x in m]
    assert fm.forecasts(late,["next"],"2026-06-01T00:00Z")==before
