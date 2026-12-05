import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),"..","multi"))
import us_predictions as up

def game(i,date,home,away,hs=None,as_=None,league="nba"):
    return {"league":league,"sport":"basketball","id":str(i),"date":date,"season":2026,"neutral":False,
            "state":"post" if hs is not None else "pre","hid":home,"aid":away,"home":home,"away":away,"hs":hs,"as":as_}

# Six rounds between A, B, C and D so both sides have the five games Elo needs; A wins everything.
HISTORY=[]
for k in range(6):
    d=f"2026-11-{10+k:02d}T00:00Z"
    HISTORY+= [game(f"h{k}a",d,"A","B",110,90),game(f"h{k}b",d,"C","D",100,95)]

def board_game(i,kick,home="A",away="C",f=(0.7,0.3),c=(0.68,0.32),league="nba"):
    return {"id":i,"competition":league,"kickoff":kick,"home":home,"away":away,
            "legs":[{"m":"winner","s":"home","f":f[0],"c":c[0]},{"m":"winner","s":"away","f":f[1],"c":c[1]},{"m":"total","s":"over","f":0.5,"c":0.5}]}

NOW="2026-11-20T12:00Z"

def test_a_board_game_is_logged_with_three_chances_and_frozen_once_it_starts():
    games=HISTORY+[game("g1","2026-11-21T00:00Z","A","C")]
    log,_=up.build([board_game("g1","2026-11-21T00:00Z")],games,{},{},NOW)
    e=log["g1"]
    assert e["market"]==0.7 and e["engine"]==0.68 and e["elo"]>0.5 and e["at"]==NOW
    # After kickoff the board's new numbers are ignored.
    later="2026-11-21T01:00Z"
    log,_=up.build([board_game("g1","2026-11-21T00:00Z",f=(0.2,0.8),c=(0.2,0.8))],games,{},log,later)
    assert log["g1"]["market"]==0.7

def test_elo_uses_earlier_games_only():
    # The same game, played: its own score must not move its forecast.
    won=HISTORY+[game("g1","2026-11-21T00:00Z","A","C",80,120)]
    lost=HISTORY+[game("g1","2026-11-21T00:00Z","A","C",120,80)]
    a,_=up.build([board_game("g1","2026-11-21T00:00Z")],won,{},{},NOW)
    b,_=up.build([board_game("g1","2026-11-21T00:00Z")],lost,{},{},NOW)
    assert a["g1"]["elo"]==b["g1"]["elo"]

def test_a_missed_nba_game_is_worked_out_late_from_its_price_but_college_basketball_is_not():
    games=HISTORY+[game("p1","2026-11-19T00:00Z","A","C",101,99),game("p2","2026-11-19T00:00Z","A","C",101,99,league="mens-college-basketball")]
    odds={"p1":{"H":1.5,"A":2.6},"p2":{"H":1.5,"A":2.6}}
    log,out=up.build([],games,odds,{},NOW)
    assert log["p1"]["late"] and abs(log["p1"]["market"]-up.fair2(1.5,2.6)[0])<0.001 and log["p1"]["engine"]==log["p1"]["market"]
    assert "p2" not in log
    shown={r["id"]:r for r in out["games"]}
    assert shown["p1"]["won"]==1.0 and shown["p1"]["hs"]==101

def test_the_record_counts_favourites_that_won_and_scores_each_source():
    rows=[{"league":"nba","won":1.0,"elo":0.6,"market":0.7,"engine":0.7},
          {"league":"nba","won":0.0,"elo":0.4,"market":0.6,"engine":0.55},
          {"league":"nfl","won":0.5,"elo":0.5,"market":0.5,"engine":0.5}]
    r=up.record(rows)
    assert r["nba"]["n"]==2 and r["nba"]["elo"]["hit"]==1.0 and r["nba"]["market"]["hit"]==0.5
    assert r["nba"]["market"]["logloss"]>r["nba"]["elo"]["logloss"]
    assert "nfl" not in r and r["all"]["n"]==2
