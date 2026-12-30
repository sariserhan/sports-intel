import sys,os
sys.path.insert(0,os.path.join(os.path.dirname(__file__),"..","engine"))
from picks import form_before,league_form,table_before,points

def game(lg,date,h,a,hs,as_,stage=None):
    return {"league":lg,"season":2026 if lg=="usa.1" else 2025 if date<"2026-07" else 2026,"date":date,"hid":h,"aid":a,"hs":hs,"as":as_,"stage":stage}

def test_cup_form_is_this_seasons_league_form():
    ms=[game("eng.1","2026-05-01T15:00Z","A","B",0,3),                 # last season: ignored
        *[game("eng.1",f"2026-09-0{i}T15:00Z","A",f"X{i}",2,0) for i in range(1,6)],
        game("eng.fa","2026-09-08T15:00Z","A","Y",0,1)]                # a cup game is not league form
    assert form_before(league_form(ms),"A","2026-12-05T15:00Z")=="WWWWW"

def test_no_form_for_a_club_outside_the_collected_leagues():
    assert form_before(league_form([]),"Z","2026-12-05T15:00Z") is None

def test_form_only_counts_games_before_kickoff():
    ms=[game("eng.1","2026-09-01T15:00Z","A","B",1,0),game("eng.1","2026-12-06T15:00Z","A","B",0,1)]
    assert form_before(league_form(ms),"A","2026-12-05T15:00Z")=="W"

def test_mls_table_and_form_leave_out_playoffs():
    ms=[game("usa.1","2026-08-01T00:00Z","A","B",1,0,"regular-season"),
        game("usa.1","2026-11-20T00:00Z","B","A",3,0,"eastern-conference-playoffs---round-one")]
    t=table_before(ms,"usa.1","2026-12-03T00:00Z")
    assert t["A"][0]==1 and t["A"][2]==1
    assert form_before(league_form(ms),"A","2026-12-03T00:00Z")=="W"

def test_table_orders_by_points_then_goal_difference():
    ms=[game("uefa.champions","2026-10-01T19:00Z","A","B",3,0),game("uefa.champions","2026-10-01T19:00Z","C","D",1,0)]
    t=table_before(ms,"uefa.champions","2026-12-08T19:00Z")
    assert [t[x][0] for x in "ACDB"]==[1,2,3,4] and t["A"][1]==4

def test_points():
    assert points("WDLWW")==10

def test_national_team_form_spans_nations_league_stages():
    ms=[game("uefa.nations","2026-11-14T19:45Z","N","O",2,0,"league-phase"),
        game("uefa.nations","2027-03-20T19:45Z","N","P",0,1,"quarterfinals")]
    assert form_before(league_form(ms),"N","2027-03-23T19:45Z")=="WL"

def test_americas_are_calendar_year_and_market_only():
    from collect import LEAGUES, CUPS, OTHER_LEAGUES, MONTHS, season_of
    from picks import can_go_to_extra_time
    for code in ("col.1","conmebol.libertadores","conmebol.sudamericana","concacaf.champions"):
        assert code in MONTHS and code not in LEAGUES
        assert code in (OTHER_LEAGUES if code=="col.1" else CUPS)
        assert season_of(code,"2027-02-01")==2027
    assert not can_go_to_extra_time("cup",{"stage":"group-stage"})
    assert can_go_to_extra_time("cup",{"stage":"quarterfinals"})

def test_colombia_has_separate_tables_and_league_form():
    ms=[dict(game("col.1","2026-04-01","A","B",3,0,"apertura"),season=2026),
        game("col.1","2026-08-01","B","A",1,0,"clausura"),
        game("col.1","2026-11-20","B","A",0,1,"final")]
    assert table_before(ms,"col.1","2026-05-01","apertura")["A"]==(1,2,1)
    assert table_before(ms,"col.1","2026-12-01","clausura")["B"]==(1,2,1)
    assert form_before(league_form(ms),"A","2026-12-01")=="WL"
