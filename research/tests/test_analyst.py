import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),"..","analyst"))
import features as F

def m(i,date,h,a,hs,as_):
    return {"id":str(i),"date":date,"hid":h,"aid":a,"hs":hs,"as":as_}

def st(shots,sot,passes,tackles,inter,fouls):
    return {"totalShots":shots,"shotsOnTarget":sot,"totalPasses":passes,"accuratePasses":passes*0.8,"totalTackles":tackles,
            "interceptions":inter,"foulsCommitted":fouls,"possessionPct":50.0,"totalLongBalls":passes*0.1,"totalCrosses":10}

def xi(prefix,n=11): return [[f"{prefix}{k}","M",k+1] for k in range(n)]

def test_shapes_of_formations():
    assert F.shape("3-5-2")=={"back3":1.0,"two_up":1.0,"lone":0.0}
    assert F.shape("5-4-1")["back3"]==1.0 and F.shape("4-2-3-1")=={"back3":0.0,"two_up":0.0,"lone":1.0}
    assert F.shape("4-4-2")["two_up"]==1.0 and F.shape("x")is None

def test_pressing_is_opponent_passes_per_defensive_action():
    g=F.per_game(st(15,6,400,20,10,10),st(8,2,500,15,5,12),2,0)
    assert g["press"]==500/40 and abs(g["xg_for"]-(0.3*6+0.04*9))<1e-9 and g["tempo"]==23

def test_a_game_never_sees_its_own_result_or_line_up():
    ms=[m(1,"2026-01-01T15:00Z","A","B",3,0),m(2,"2026-01-08T15:00Z","A","B",0,0)]
    tac={"1":{"f":{"home":"3-5-2","away":"4-4-2"},"xi":{"home":xi("a"),"away":xi("b")},"st":{"home":st(15,6,400,20,10,10),"away":st(8,2,500,15,5,12)}},
         "2":{"f":{"home":"4-4-2","away":"4-4-2"},"xi":{"home":xi("z"),"away":xi("b")},"st":{"home":st(1,1,100,1,1,1),"away":st(1,1,100,1,1,1)}}}
    out=list(F.walk(ms,tac))
    _,h1,a1=out[0]
    assert h1["elo"]==1500 and h1["gf"] is None and h1["back3"] is None and h1["xi_regulars"] is None
    _,h2,a2=out[1]
    assert h2["elo"]>1500 and h2["gf"]==3 and h2["back3"]==1.0 and h2["xg_for"]==0.3*6+0.04*9

def test_the_expected_eleven_and_its_regulars():
    t=F.Team()
    for k in range(4): t.xis.append({f"p{j}" for j in range(11)}); t.formations.append("4-3-3")
    t.xis.append({f"p{j}" for j in range(10)}|{"new"}); t.formations.append("3-5-2")
    xi,form=F.predicted(t)
    assert set(xi)=={f"p{j}" for j in range(11)} and form=="4-3-3"
    assert abs(F.regulars(t,xi)-(10+0.8))<1e-9
    assert F.regulars(t,[f"q{j}" for j in range(11)])==0
