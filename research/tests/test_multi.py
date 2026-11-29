import math,os,sys
ROOT=os.path.join(os.path.dirname(__file__),"..")
sys.path[:0]=[os.path.join(ROOT,"multi"),ROOT]
from us_engine import fair2,features,_signed_run
from us_picks import key_players
import slip

def test_fair2_sums_to_one_and_keeps_the_favourite():
    h,a=fair2(1.30,3.75)
    assert abs(h+a-1)<1e-9 and h>a and h<1/1.30

def test_fair2_puts_more_margin_on_the_long_shot():
    h,a=fair2(1.30,3.75)
    assert (1/1.30)/h < (1/3.75)/a

def test_signed_run():
    assert _signed_run([1,0,0,0])==-3 and _signed_run([0,1,1])==2 and _signed_run([1,0.5])==0

def game(i,date,h,a,hs,as_,season=2027):
    return {"id":str(i),"league":"nba","sport":"basketball","season":season,"date":date,"hid":h,"aid":a,"hs":hs,"as":as_,"neutral":False}

def test_features_use_only_earlier_games():
    gs=[game(i,f"2026-11-{i+1:02d}T00:00Z","A","B",100,90) for i in range(6)]+[game(99,"2026-11-20T00:00Z","A","B",None,None)]
    out={g["id"]:(f,c) for g,f,c in features(gs)}
    f,c=out["5"]                               # the sixth game sees five earlier ones
    assert c["form"]["home"]=="WWWWW" and c["run"]["away"]==-5
    assert out["99"][1]["form"]["home"]=="WWWWW"

def test_back_to_back_and_rest():
    gs=[game(i,f"2026-11-{2*i+1:02d}T00:00Z","A","B",100,90) for i in range(5)]+[game(9,"2026-11-10T00:00Z","A","C",100,90),
        game(10,"2026-11-11T00:00Z","A","B",None,None)]
    f,c=[(f,c) for g,f,c in features(gs) if g["id"]=="10"][0]
    assert f["b2b_home"]==1.0 and f["b2b_away"]==0.0 and c["rest"]["home"]==1.0

def test_key_players_need_half_of_the_last_games():
    gs=[game(i,f"2026-11-{i+1:02d}T00:00Z","A","B",100,90) for i in range(4)]
    used={"0":{"home":["Star","X"],"away":[]},"1":{"home":["Star"],"away":[]},"2":{"home":["Star","Y"],"away":[]},"3":{"home":["Z"],"away":[]}}
    assert key_players(gs,used)[("nba",2027,"A")]=={"Star"}

def leg(c,p,comp="x",k="2026-12-05"): return {"chance":c,"price":p,"competition":comp,"kickoff":k,"market":"winner"}

def test_slip_reaches_the_target_with_the_best_chance():
    legs=[leg(0.9,1.08),leg(0.9,1.08),leg(0.5,2.0),leg(0.48,2.0),leg(0.8,1.2)]
    s=slip.best_of(legs,2,3.5,None)
    assert s and math.prod(l["price"] for l in s)>=3.5
    assert sorted(l["chance"] for l in s)==[0.48,0.5]

def test_slip_is_none_when_the_target_cannot_be_reached():
    assert slip.best_of([leg(0.9,1.1),leg(0.9,1.1)],2,10,None) is None

def test_slip_respects_the_per_competition_cap():
    legs=[leg(0.5,2.0,"a"),leg(0.5,2.0,"a"),leg(0.45,2.2,"b")]
    s=slip.best_of(legs,2,4,1)
    assert sorted(l["competition"] for l in s)==["a","b"]
