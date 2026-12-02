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
