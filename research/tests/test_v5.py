from datetime import timedelta
import numpy as np
import pytest
from v5.features import at,build,read,save,digest,VERSION
from v5.engine import norm,apply,calibrators,weights,pool,PRIOR,draw_adjust,fit_base,components
from v5.forward import blend,point,prices,value,settle,commit
from v5.replay import folds
from v5.train import load,rollback
from v5.report import metrics,reliability

START=at("2025-12-01T12:00Z")
P=[.55,.25,.20]


def matches(n=12):
    return [dict(id=str(i),hid="h",aid="a",date=(START+timedelta(days=i)).isoformat(),
                 league="eng.1",season=2025,hs=i%3,**{"as":1},finish="FT") for i in range(n)]


def test_same_game_and_late_result_do_not_leak(tmp_path):
    games=matches()
    cache=tmp_path/"f.gz"
    rows,_,info=build(games,{},cache)
    assert info["eligible"]==7
    assert build(games,{},cache)[2]["reused"]==12
    games[-1]["hs"]=12
    stats={"11":{"st":{"home":{"totalShots":90},"away":{"totalShots":2}}}}
    after,_,info=build(games,stats,cache)
    assert info["reused"]==11 and after[-1][1]==rows[-1][1]
    games[7]["hs"]=4
    assert build(games,{},cache)[2]["reused"]==7
    assert len(build(games,{},cutoff=START+timedelta(days=11,hours=3))[0])==6


def test_missing_observed_goals_remain_missing():
    x=build(matches(),{})[0][-1][1]
    assert "h_observed_xg" not in x and "h_proxy_xg" not in x and "a_minutes14" not in x
    assert x["league_rate"]>0 and x["absolute_gap"]>=0


def test_forecast_origins_are_disjoint():
    rows=build(matches(200),{})[0]
    tested=set()
    for train,test in folds(rows):
        assert at(train[-1][0]["date"])+timedelta(hours=4)<=at(test[0][0]["date"])
        ids={m["id"] for m,_,_ in test}
        assert ids.isdisjoint(tested)
        tested.update(ids)
    assert tested


@pytest.mark.parametrize("bad",[[0,0,0],[-1,1,1],[1,2],[np.nan,1,1]])
def test_invalid(bad):
    with pytest.raises(ValueError):
        norm(bad)


def test_calibration_and_binary_draw():
    p=np.random.default_rng(1).dirichlet([2,2,2],400)
    y=np.arange(len(p))%3
    methods=calibrators(p,y)
    assert set(methods)=={"raw","multiclass","isotonic","platt"}
    for method,param in methods.items():
        out=apply(p,method,param)
        assert np.allclose(out.sum(1),1) and np.all(out>0)
    assert set(calibrators(p[:10],y[:10]))=={"raw"}
    x=draw_adjust(p,np.full(len(p),.3))
    assert np.allclose(x[:,1],.3) and np.allclose(x[:,0]/x[:,2],p[:,0]/p[:,2])


def test_ensemble_and_reliability():
    scores={k:np.tile(P,(600,1)) for k in PRIOR}
    scores["catboost"]=np.tile([.1,.5,.4],(600,1))
    w=weights(scores,np.zeros(600,int))
    assert w["lightgbm"]>w["catboost"] and np.allclose(pool(scores,w).sum(1),1)
    assert reliability(P,[P,P],1)["confidence"]!=max(P)
    assert np.allclose(blend(P,P,None,[]),P)
    assert metrics([P],[1])["recall"]==[None,0,None]


def test_native_models_round_trip_and_seed(tmp_path):
    rows=build(matches(240),{})[0]
    first=fit_base(rows)
    save(tmp_path/"model.gz",first)
    out=components(read(tmp_path/"model.gz"),rows[:8])
    again=components(fit_base(rows),rows[:8])
    assert not first["local"]
    for k in out:
        np.testing.assert_allclose(out[k],again[k])


def test_artifact_integrity_and_rollback(tmp_path):
    keys=[]
    for n in (1,2):
        artifact=dict(version=VERSION,n=n)
        keys.append(digest(artifact))
        save(tmp_path/(keys[-1]+".gz"),artifact)
    save(tmp_path/"active.json",dict(id=keys[1],previous=keys[0]))
    rollback(tmp_path)
    assert load(tmp_path)["n"]==1
    save(tmp_path/(keys[0]+".gz"),{})
    with pytest.raises(ValueError):
        load(tmp_path)


def test_quotes_must_be_observed_and_available_and_sportsbook_only():
    game=dict(league="en.1",kickoff=(START+timedelta(hours=3)).isoformat())
    line=dict(h2h=dict(home=2,draw=3,away=4),at=START.isoformat())
    event=dict(home="A",away="B",commence=game["kickoff"],books={"betmgm":line,"kalshi":line,"polymarket":line})
    feed=dict(soccer={"en.1":dict(at=START.isoformat(),events=[event])})
    q=prices(feed,game,event,START)
    assert set(q)=={"betmgm"} and sum(q["betmgm"]["fair"])==pytest.approx(1)
    assert value(P,P,q,[False]*3)[0]["eligible"]
    assert not value(P,P,q,[True]*3)[0]["eligible"]
    line["at"]=(START+timedelta(seconds=1)).isoformat()
    assert not prices(feed,game,event,START)


def test_history_and_settlement_require_correct_fixture():
    g=dict(confirmed=False,market=P,kickoff=START.isoformat(),espn="4",result=0,settled=START.isoformat())
    history=point(g,np.array(P),START-timedelta(hours=2),{})
    assert len(point(g,np.array(P),START-timedelta(hours=1),dict(history=history)))==1
    g["confirmed"]=True
    assert len(point(g,np.array(P),START-timedelta(hours=1),dict(history=history)))==2
    ledger={"one":dict(kickoff=START.isoformat(),id="9")}
    settle(ledger,{"one":g},START)
    assert "result" not in ledger["one"]
    g["espn"]="9"
    settle(ledger,{"one":g},START)
    assert ledger["one"]["result"]==0


def test_only_acknowledged_forecasts_count(tmp_path,monkeypatch):
    monkeypatch.setattr("v5.forward.OUT",tmp_path)
    save(tmp_path/"pending.gz",dict(generatedAt="abc",rows={"a":dict(kickoff=START.isoformat())}))
    commit()
    assert read(tmp_path/"ledger.gz") is None
    save(tmp_path/"receipt.json",dict(generatedAt="abc",builtAt=(START-timedelta(minutes=5)).isoformat(),keys=["a"]))
    commit()
    assert "a" in read(tmp_path/"ledger.gz")


def test_context_uses_only_settled_evidence_and_bounded_adjustments():
    from v5.context import fit_context,adjust,signals
    x=signals(dict(confirmed=True,market=P,opening=[.5,.3,.2]),{"h_replacement":.1,"a_replacement":.2},None,None)
    assert x["replacement"]==pytest.approx(-.1)
    assert x["movement_draw"]==pytest.approx(-.05)
    assert fit_context([]) is None
    assert np.allclose(adjust(P,x,None),P)
    shifted=adjust(P,x,([("replacement",0,1)],np.array([[5,0,0]])))
    assert shifted[0]<P[0] and sum(shifted)==pytest.approx(1)


def test_closing_quote_is_only_for_settlement():
    ledger={"g":dict(id="1",kickoff=START.isoformat(),models={"Market":P},
                      observed=(START-timedelta(minutes=12)).isoformat(),
                      bet=dict(side="home",price=2,at=(START-timedelta(hours=3)).isoformat()))}
    g=dict(espn="1",kickoff=START.isoformat(),settled=(START+timedelta(hours=3)).isoformat(),result=0)
    settle(ledger,{"g":g},START)
    assert "clv" not in ledger["g"]
    settle(ledger,{"g":g},START+timedelta(hours=4))
    assert ledger["g"]["clv"]==pytest.approx(.1)
    assert ledger["g"]["return"]==1
