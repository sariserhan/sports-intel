import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import matchup

def m(id,date,hid,aid,hs,as_,league="ger.1",home=None,away=None):
    return {"id":id,"league":league,"date":date,"hid":hid,"aid":aid,"home":home or f"T{hid}","away":away or f"T{aid}","hs":hs,"as":as_}

GAMES=[m("1","2026-11-01T15:00Z","A","B",2,0),m("2","2026-11-08T15:00Z","C","A",1,1),m("3","2026-11-15T15:00Z","A","C",0,3),
       m("4","2026-11-22T15:00Z","B","A",2,2,league="uefa.champions"),m("5","2026-11-29T15:00Z","B","C",1,0),
       m("6","2026-12-06T15:00Z","A","B",None,None)]
STATS={"1":{"home":{"shots":15,"on_target":6,"possession":60},"away":{"shots":5,"on_target":1,"possession":40}},
       "3":{"home":{"shots":9,"on_target":2,"possession":55},"away":{"shots":11,"on_target":7,"possession":45}}}

def test_a_team_profile_uses_only_finished_games_before_kickoff_from_every_competition():
    ix=matchup.Index(GAMES,STATS)
    a=matchup.team(ix,"ger.1","A","2026-12-06T15:00Z","h")
    assert a["n"]==4 and (a["w"],a["d"],a["l"])==(1,2,1)
    assert a["gf"]==1.25 and a["ga"]==1.5 and a["cs"]==1 and a["fts"]==1
    assert a["last"][0]==["2026-11-22","TB","a",2,2] and a["last"][-1]==["2026-11-01","TB","h",2,0]
    assert a["ns"]==2 and a["sf"]==12 and a["sa"]==8 and a["tf"]==4 and a["ta"]==4 and a["pos"]==58
    assert a["v"]=={"n":2,"w":1,"d":0,"l":1,"gf":1.0,"ga":1.5}
    assert matchup.team(ix,"ger.1","A","2026-11-01T15:00Z","h") is None

def test_a_game_has_both_teams_and_their_meetings_from_the_home_sides_view():
    g=matchup.game(matchup.Index(GAMES,STATS),GAMES[-1])
    assert g["h2h"]==[["2026-11-22",0,2,2],["2026-11-01",1,2,0]]
    assert g["away"]["v"]=={"n":1,"w":0,"d":0,"l":1,"gf":0.0,"ga":2.0}
    assert set(g)=={"home","away","h2h"}

def test_american_sports_key_teams_by_league_and_leave_out_goal_counts():
    games=[m("1","2026-11-01T00:00Z","1","2",110,100,league="nba"),m("2","2026-11-02T00:00Z","1","2",3,2,league="nhl"),
           m("3","2026-11-05T00:00Z","1","2",None,None,league="nba")]
    ix=matchup.Index(games,by_league=True)
    a=matchup.team(ix,"nba","1","2026-11-05T00:00Z","h")
    assert a["n"]==1 and a["gf"]==110 and "cs" not in a and "d" not in a and "d" not in a["v"]
    assert matchup.game(ix,games[-1])["h2h"]==[["2026-11-01",1,110,100]]

def test_a_game_with_no_history_on_either_side_has_no_profile():
    assert matchup.game(matchup.Index([]),GAMES[-1]) is None

def test_older_results_add_meetings_but_not_form():
    past=[m("p1","2024-03-01T15:00Z","B","A",1,0),m("p2","2023-09-01T15:00Z","A","B",3,1),m("p3","2023-01-01T15:00Z","A","B",0,0),
          m("1","2026-11-01T15:00Z","A","B",2,0),m("x","2024-01-01T15:00Z","A","C",5,0)]
    ix=matchup.Index(GAMES,STATS,past=past)
    g=matchup.game(ix,GAMES[-1])
    # Newest first, at most four, the collectors' copy of a game kept once.
    assert g["h2h"]==[["2026-11-22",0,2,2],["2026-11-01",1,2,0],["2024-03-01",0,0,1],["2023-09-01",1,3,1]]
    assert g["home"]["n"]==4   # form still reads only the collectors' games

def test_meetings_of_american_teams_stay_within_their_league():
    past=[m("p1","2024-01-01T00:00Z","1","2",100,90,league="nba"),m("p2","2024-01-02T00:00Z","1","2",4,1,league="nhl")]
    games=[m("1","2026-11-01T00:00Z","1","3",110,100,league="nba"),m("3","2026-11-05T00:00Z","1","2",None,None,league="nba")]
    assert matchup.game(matchup.Index(games,by_league=True,past=past),games[-1])["h2h"]==[["2024-01-01",1,100,90]]

def test_a_meeting_names_its_stadium_from_either_copy_of_the_game():
    past=[dict(m("1","2026-11-01T15:00Z","A","B",2,0),venue="RAMS Park"),dict(m("p","2024-01-01T15:00Z","B","A",1,1),venue="Ülker Stadyumu")]
    g=matchup.game(matchup.Index(GAMES,STATS,past=past),GAMES[-1])
    assert g["h2h"]==[["2026-11-22",0,2,2],["2026-11-01",1,2,0,"RAMS Park"],["2024-01-01",0,1,1,"Ülker Stadyumu"]]
