import os,sys
sys.path[:0]=[os.path.join(os.path.dirname(__file__),".."),os.path.join(os.path.dirname(__file__),"..","engine"),os.path.join(os.path.dirname(__file__),"..","multi")]
from markets import Calibration
import weekly

def game(**kw):
    g={"id":"1","sport":"soccer","competition":"esp.1","kind":"league","kickoff":"2026-12-05T20:00Z","home":"Barcelona","away":"Celta Vigo",
       "prices":{"H":1.25,"D":6.0,"A":11.0,"line":2.5,"over":1.6,"under":2.3,"open":{"H":1.3,"D":None,"A":10.0}},"winner":None,
       "form":{"home":"WWWWW","away":"LLLLL"},"rank":None,"hold":{"home":[],"away":["backed side cold"],"total":[]}}
    g.update(kw); return g

def calibration():
    cal=Calibration()
    for i in range(400): cal.add("soccer","winner",0.8,i%5!=0)
    return cal

def test_board_keeps_every_leg_and_the_holds_by_side():
    cal=calibration(); g=game()
    every=weekly.legs_of(g,cal,{("soccer","winner"):cal.verdict("soccer","winner")})
    b=weekly.board([g],every,cal)
    out=b["games"][0]
    assert len(out["legs"])==len(every)==9                      # winner, draw, totals, both double chances and both teams to score
    est=[l for l in out["legs"] if l.get("e")]
    assert {(l["m"],l["s"]) for l in est}=={("double_chance","home"),("double_chance","away"),("btts","yes"),("btts","no")}
    assert out["hold"]["away"]==["backed side cold"]
    assert out["open"]=={"H":1.3,"A":10.0}                       # a missing opening price is left out
    assert "rank" not in out and "rest_days" not in out          # empty context is not written
    total=next(l for l in out["legs"] if l["m"]=="total")
    assert total["u"] is False and total["n"]=="never tested"    # the reason a market is not used travels with the leg
    assert set(b["history"])=={"soccer/winner"} and b["history"]["soccer/winner"][0]["n"]==400

def test_board_skips_a_game_without_legs():
    cal=calibration()
    assert weekly.board([game(prices={})],[],cal)["games"]==[]
