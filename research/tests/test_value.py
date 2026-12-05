import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import value

BET={"key":"1|winner|home|null","id":"1","sport":"basketball","competition":"nba","kickoff":"2026-12-02T00:00Z","home":"H","away":"A",
     "market":"winner","side":"home","line":None,"pick":"H to win","book":"betmgm","price":2.1,"fair":0.5,"edge":0.05,"found":"2026-12-01T05:20Z","last":"2026-12-01T10:45Z"}
# DraftKings closed at 1.8 home, 2.0 away: about 53% home without margin, so 2.10 beat the close.
CLOSE={"1":{"o":{"H":1.8,"A":2.0},"hs":110,"as":100,"finish":"Final"}}

def test_a_bet_is_scored_against_the_close_and_the_result():
    [r]=value.scored([BET],CLOSE)
    assert r["clv"]>0 and r["won"]==1 and 0.5<r["close_chance"]<0.56

def test_the_record_adds_up_and_groups_by_sport_and_book():
    lost={**BET,"key":"2|winner|home|null","id":"2","book":"kalshi","price":2.0,"edge":0.0}
    rs=value.scored([BET,lost],{**CLOSE,"2":{"o":{"H":2.2,"A":1.7},"hs":90,"as":100,"finish":"Final"}})
    rec=value.record(rs,"2026-12-03T05:00Z")
    top=rec["rows"][0]
    assert top["group"]=="all" and top["n"]==2 and top["settled"]==2 and top["won"]==1
    assert abs(top["roi"]-(1.1-1)/2)<1e-9 and top["expected"]==1.0 and top["beat"]==0.5
    groups={r["group"] for r in rec["rows"]}
    assert {"Basketball","At BetMGM","At Kalshi"}<=groups

def test_a_game_not_yet_played_is_logged_but_not_scored():
    later={**BET,"kickoff":"2026-12-09T00:00Z"}
    rec=value.record(value.scored([later],{}),"2026-12-03T05:00Z")
    assert rec["logged"]==1 and rec["rows"]==[]
