import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
from markets import Calibration
from explain import explain,handicap_words,poss

def cal():
    c=Calibration()
    for i in range(400): c.add("basketball","winner",0.72,1 if i%10<7 else 0)
    return c

def leg(**k):
    return {"id":"1","sport":"basketball","market":"winner","side":"home","line":None,"pick":"Celtics to win","price":1.35,
            "priced_chance":0.72,"chance":0.70,"held_because":[],"market_usable":True,"market_note":None,**k}

GAME={"home":"Celtics","away":"Wizards","prices":{"open":{"H":1.45}},"form":{"home":"WWLWW","away":"LLWLL"},
      "rank":{"home":2,"away":28,"of":30},"rest_days":{"home":2.0,"away":1.0},"key_out":{"home":[],"away":["Anthony Davis (Out)"]}}

def test_two_paragraphs_from_the_numbers_used():
    price,checks=explain(leg(),GAME,cal())
    assert "1.35" in price and "72%" in price and "lowers the chance to 70%" in price and "shortened from 1.45" in price
    assert "2nd" in checks and "28th of 30" in checks and "Wizards play on the second night" in checks
    assert "Wizards are missing Anthony Davis (Out)" in checks and "No check holds it back" in checks

def test_a_held_leg_says_why():
    assert "held back" in explain(leg(held_because=["backed side cold"]),GAME,cal())[1]

def test_a_total_backs_neither_side():
    checks=explain(leg(market="total",side="over",line=221.5,pick="Over 221.5 points"),GAME,cal())[1]
    assert "backs neither side" in checks and "No check holds" not in checks

def test_handicap_words():
    assert handicap_words("Bills",-3.0)=="Bills must win by more than 3; winning by exactly 3 returns the stake."
    assert handicap_words("Wizards",7.5)=="Wizards cover unless they lose by more than 7.5."

def test_possessive():
    assert poss("Flyers")=="Flyers'" and poss("Ajax")=="Ajax's"
