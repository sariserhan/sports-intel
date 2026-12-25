import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),"..","multi"))
import football_predictions as fp

NOW="2026-12-09T12:00Z"

def board_game(i,kick,league="uefa.champions",f=(0.5,0.25,0.25),c=(0.48,0.26,0.26)):
    legs=[{"m":"winner","s":s,"f":f[k],"c":c[k]} for k,s in enumerate(("home","draw","away"))]
    return {"id":i,"sport":"soccer","competition":league,"kickoff":kick,"home":"H","away":"A","legs":legs+[{"m":"total","s":"over","f":0.5,"c":0.5}]}

def result(i,date,hs,as_,finish="FT"):
    return {"id":i,"date":date,"state":"post","hs":hs,"as":as_,"finish":finish}

def test_a_board_game_is_logged_and_frozen_once_it_starts():
    log,_=fp.build([board_game("g1","2026-12-09T20:00Z")],{},{},{},NOW)
    assert log["g1"]["market"]==[0.5,0.25,0.25] and log["g1"]["engine"]==[0.48,0.26,0.26] and log["g1"]["at"]==NOW
    log,_=fp.build([board_game("g1","2026-12-09T20:00Z",f=(0.1,0.1,0.8))],{},{},log,"2026-12-09T21:00Z")
    assert log["g1"]["market"]==[0.5,0.25,0.25]

def test_the_frozen_models_ten_leagues_stay_in_their_own_table():
    analyst={"g2":{"league":"eng.1","kickoff":"2026-12-09T20:00Z","home":"H","away":"A","early":{"p":[0.5,0.3,0.2]}}}
    log,out=fp.build([board_game("g1","2026-12-09T20:00Z",league="esp.1")],analyst,{},{},NOW)
    assert log=={} and out["games"]==[]

def test_the_analysts_log_fills_days_before_this_log_and_games_settle_on_90_minutes():
    analyst={"g3":{"league":"uefa.europa","kickoff":"2026-12-08T20:00Z","home":"H","away":"A","early":{"p":[0.4,0.3,0.3]},"confirmed":{"p":[0.6,0.2,0.2]},"market":[0.5,0.3,0.2]},
             "g4":{"league":"uefa.europa","kickoff":"2026-12-08T20:00Z","home":"H2","away":"A2","early":{"p":[0.2,0.3,0.5]}}}
    matches={"g3":result("g3","2026-12-08T20:00Z",2,1),"g4":result("g4","2026-12-08T20:00Z",2,1,"AET")}
    _,out=fp.build([],analyst,matches,{},NOW)
    g3,g4=sorted(out["games"],key=lambda r:r["id"])
    assert g3["analyst"]==[0.6,0.2,0.2] and g3["market"]==[0.5,0.3,0.2] and g3["engine"] is None
    assert (g3["hs"],g3["as_"],g3["won"])==(2,1,0)
    assert g4["won"]==1  # won in extra time: a draw after 90 minutes
    rec=out["record"]["uefa.europa"]
    assert rec["n"]==2 and rec["analyst"]["hit"]==0.5 and rec["market"]["n"]==1 and "engine" not in rec

def test_only_the_past_week_is_shown():
    analyst={"old":{"league":"aus.1","kickoff":"2026-11-20T08:00Z","home":"H","away":"A","early":{"p":[0.4,0.3,0.3]}}}
    _,out=fp.build([],analyst,{},{},NOW)
    assert out["games"]==[]

def test_rating_and_goals_are_logged_before_kickoff_and_frozen_after():
    models={"g1":{"rating":[0.5,0.3,0.2],"goals":[0.45,0.3,0.25]}}
    log,out=fp.build([board_game("g1","2026-12-09T20:00Z",league="eng.2")],{},{},{},NOW,models)
    assert log["g1"]["rating"]==[0.5,0.3,0.2] and out["games"][0]["goals"]==[0.45,0.3,0.25]
    log,_=fp.build([],{},{},log,"2026-12-09T21:00Z",{"g1":{"rating":[0.1,0.1,0.8],"goals":None}})
    assert log["g1"]["rating"]==[0.5,0.3,0.2]

def test_an_analyst_only_game_keeps_its_market_and_gains_the_models():
    analyst={"g5":{"league":"eng.3","kickoff":"2026-12-09T20:00Z","home":"H","away":"A","early":{"p":[0.4,0.3,0.3]},"market":[0.5,0.3,0.2]}}
    _,out=fp.build([],analyst,{},{},NOW,{"g5":{"rating":[0.6,0.25,0.15],"goals":None}})
    g=out["games"][0]
    assert g["market"]==[0.5,0.3,0.2] and g["rating"]==[0.6,0.25,0.15] and g["goals"] is None

def test_the_record_scores_rating_and_goals():
    log,_=fp.build([board_game("g6","2026-12-09T20:00Z",league="eng.2")],{},{},{},NOW,{"g6":{"rating":[0.5,0.3,0.2],"goals":[0.6,0.2,0.2]}})
    _,out=fp.build([],{},{"g6":result("g6","2026-12-09T20:00Z",1,0)},log,"2026-12-10T12:00Z")
    assert out["record"]["all"]["rating"]["hit"]==1 and out["record"]["all"]["goals"]["n"]==1
