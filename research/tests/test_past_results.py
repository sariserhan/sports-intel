import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import datetime as dt
import past_results

def ev(id,done=True,season_type=2,hs="2",as_="1"):
    return {"id":id,"date":"2024-03-01T15:00Z","status":{"type":{"completed":done}},"season":{"type":season_type},
            "competitions":[{"competitors":[{"homeAway":"home","team":{"id":"10"},"score":hs},{"homeAway":"away","team":{"id":"20"},"score":as_}]}]}

def test_only_finished_games_are_kept_and_preseason_is_left_out_for_american_sports():
    assert past_results.rows([ev("1"),ev("2",done=False)],"tur.1")==[["1","2024-03-01T15:00","tur.1","10","20",2,1,None]]
    assert past_results.rows([ev("3",season_type=1)],"nba",us=True)==[]
    assert past_results.rows([ev("3",season_type=1)],"tur.1")!=[]

def test_months_run_to_the_last_month_that_has_ended():
    assert past_results.ended(dt.date(2026,12,7))=="202611" and past_results.ended(dt.date(2027,1,3))=="202612"
    assert past_results.months_to("201903")==["201901","201902","201903"]

def test_update_fetches_each_month_once(tmp_path,monkeypatch):
    calls=[]
    def month(a):
        calls.append(a); lg,_,m=a
        return lg,m,None if m=="201902" else [[f"{lg}{m}",f"{m[:4]}-{m[4:]}-01T15:00",lg,"10","20",1,0,"Ground"]]
    monkeypatch.setattr(past_results,"OUT",str(tmp_path)); monkeypatch.setattr(past_results,"month",month)
    past_results.update("t",{"tur.1":"soccer"},last="201903")
    assert [g["id"] for g in past_results.games("t")]==["tur.1201901","tur.1201903"]
    calls.clear(); past_results.update("t",{"tur.1":"soccer"},last="201903")
    assert calls==[("tur.1","soccer","201902")]   # only the month that did not load is asked again
