import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import clv

LEG={"sport":"basketball","home":"H","away":"A","market":"winner","side":"home","line":None,"price":1.6}
CLOSE={"o":{"H":1.5,"A":2.6},"hs":80,"as":70,"finish":"Final"}

def test_a_leg_is_scored_against_the_margin_free_closing_chance():
    r=clv.score(LEG,CLOSE)
    q=r["close_chance"]
    assert 0.6<q<1/1.5 and abs(r["clv"]-(1.6*q-1))<1e-12 and r["clv"]>0 and r["won"]==1

def test_a_moved_line_has_no_closing_price_and_says_which_way_it_went():
    leg={**LEG,"sport":"hockey","market":"handicap","line":1.5,"price":1.4}
    close={"o":{"H":1.5,"A":2.6,"hcap":-0.5,"hcap_home":1.9,"hcap_away":1.9},"hs":3,"as":2,"finish":"Final"}
    # Closing home line is -0.5, so the away side is +0.5: our +1.5 was the better line.
    r=clv.score({**leg,"side":"away"},close)
    assert r["why"]=="line moved" and r["line_better"] is True

def test_a_game_with_no_close_is_left_out():
    assert clv.score(LEG,None)=={"why":"no closing price"}
    assert clv.score(LEG,{**CLOSE,"o":None})=={"why":"no closing price"}

def test_your_bets_are_scored_against_the_close_and_against_draftkings(tmp_path,monkeypatch):
    bet={"id":"7","placed_at":"2026-12-02T18:00:00.000Z","book":"betmgm","slip_american":None,"slip_price":None,"stake":None,
         "legs":[{"id":"1","sport":"basketball","league":"nba","kickoff":"2026-12-02T00:00Z","home":"H","away":"A","market":"winner","side":"home",
                  "line":None,"pick":"H to win","american":"+70","price":1.7,"dk":{"price":1.6,"chance":0.6}}]}
    f=tmp_path/"placed.json"; f.write_text(__import__("json").dumps([bet]))
    monkeypatch.setattr(clv,"PLACED",str(f))
    bets=clv.placed()
    rep="\n".join(clv.your_bets(bets,{"1":CLOSE}))
    assert "better on 1 of 1 legs" in rep and "+6.2% more" in rep
    assert "| 7 | 2026-12-02 | 1 | 1.70 |" in rep and "| won |" in rep

def test_the_my_bets_data_has_each_legs_state_and_totals_per_book(tmp_path,monkeypatch):
    legs=[{"id":"1","sport":"basketball","league":"nba","kickoff":"2026-12-02T00:00Z","home":"H","away":"A","market":"winner","side":"home",
           "line":None,"pick":"H to win","shown":"60¢","price":1.6667,"net":1.6,"dk":{"price":1.6,"chance":0.6}},
          {"id":"2","sport":"basketball","league":"nba","kickoff":"2026-12-09T00:00Z","home":"X","away":"Y","market":"winner","side":"away",
           "line":None,"pick":"Y to win","shown":"55¢","price":1.8182,"net":1.75,"dk":{"price":1.8,"chance":0.53}}]
    bet={"id":"9","placed_at":"2026-12-02T18:00:00.000Z","book":"kalshi","slip_american":None,"slip_price":None,"stake":None,"legs":legs}
    f=tmp_path/"placed.json"; f.write_text(__import__("json").dumps([bet])); monkeypatch.setattr(clv,"PLACED",str(f))
    d=clv.bets_data(clv.placed(),{"1":CLOSE})
    b=d["bets"][0]
    assert b["name"]=="Kalshi" and b["exchange"] and b["pays"] is None and b["result"] is None
    assert [l["state"] for l in b["legs"]]==["won","pending"]
    assert abs(b["legs"][0]["clv"]-(1.6*b["legs"][0]["close_chance"]-1))<1e-12
    # The page looks a pending leg up by its game id for live scores.
    assert b["legs"][0]["id"]=="1" and b["legs"][0]["market"]=="winner"
    k=d["books"]["kalshi"]
    assert k["legs"]==2 and k["scored"]==1 and k["settled"]==1 and k["won"]==1
    assert abs(k["vs_dk"]-((1.6/1.6-1)+(1.75/1.8-1))/2)<1e-12

def test_money_counts_stakes_returns_and_what_the_close_expected(tmp_path,monkeypatch):
    leg={"sport":"basketball","league":"nba","kickoff":"2026-12-02T00:00Z","market":"winner","side":"home","line":None,"dk":{"price":1.6,"chance":0.6}}
    slip={"id":"1","placed_at":"2026-12-01T18:00:00.000Z","book":"betmgm","slip_american":"+70","slip_price":1.7,"stake":10,
          "legs":[{**leg,"id":"1","home":"H","away":"A","pick":"H to win","shown":"+70","price":1.7}]}
    lost={"id":"2","placed_at":"2026-12-02T18:00:00.000Z","book":"betmgm","slip_american":None,"slip_price":None,"stake":5,
          "legs":[{**leg,"id":"1","home":"H","away":"A","side":"away","pick":"A to win","shown":"+150","price":2.5}]}
    # 60¢ with $30 spent and $0.50 fee: 50 contracts for $30.50, so 1.6393 a dollar.
    trade={"id":"3","placed_at":"2026-12-02T19:00:00.000Z","book":"kalshi","slip_american":None,"slip_price":None,"stake":None,
           "legs":[{**leg,"id":"1","home":"H","away":"A","pick":"H to win","shown":"60¢","price":1.6667,"net":50/30.5,"spent":30,"fee_paid":0.5},
                   {**leg,"id":"5","home":"X","away":"Y","pick":"X to win","shown":"55¢","price":1.8182,"net":1.75}]}
    unstaked={**slip,"id":"4","stake":None}
    f=tmp_path/"placed.json"; f.write_text(__import__("json").dumps([slip,lost,trade,unstaked])); monkeypatch.setattr(clv,"PLACED",str(f))
    d=clv.bets_data(clv.placed(),{"1":CLOSE})
    by={b["id"]:b["money"] for b in d["bets"]}
    assert by["4"] is None
    assert by["1"]["staked"]==10 and by["1"]["returned"]==17 and by["1"]["open"]==0
    assert by["2"]["returned"]==0
    # Only the trade with a spend counts; it won, so 50 contracts pay $50.
    assert by["3"]["staked"]==30.5 and by["3"]["returned"]==50 and by["3"]["open"]==0
    m=d["money"]
    assert m["bets"]==3 and m["staked"]==45.5 and m["profit"]==round(7-5+19.5,2)
    assert [p["balance"] for p in m["path"]]==[7,2,21.5]
    q=d["bets"][-1]["legs"][0]["close_chance"]
    assert abs(m["expected"]-round(10*(1.7*q-1)+5*(2.5*(1-q)-1)+30.5*(50/30.5*q-1),2))<0.02
