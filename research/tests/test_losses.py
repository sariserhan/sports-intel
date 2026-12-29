import json,os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import losses,rules

LEG={"id":"1","sport":"basketball","competition":"nba","kickoff":"2026-12-02T00:00Z","home":"H","away":"A","market":"winner","side":"home",
     "line":None,"pick":"H to win","price":1.5,"chance":0.65}
# Home 1.5 and away 2.6 at the close: about 63% for the home side without margin.
def close(hs,as_,h=1.5,a=2.6): return {"o":{"H":h,"A":a},"hs":hs,"as":as_,"finish":"Final"}

def test_a_loss_is_a_close_call_when_narrow_and_the_market_agreed():
    v,why=losses.verdict(LEG,close(100,103),{"close_chance":0.63})
    assert v=="close call" and why.startswith("Lost 100-103, narrowly")

def test_a_loss_by_more_is_beaten_clearly_and_says_the_score_from_our_side():
    v,why=losses.verdict({**LEG,"side":"away"},close(120,99),{"close_chance":0.63})
    assert v=="beaten clearly" and why.startswith("Lost 99-120")

def test_the_market_knew_more_when_the_close_fell_well_below_our_chance():
    v,why=losses.verdict({**LEG,"priced_chance":0.66},close(90,110),{"close_chance":0.55})
    assert v=="market knew more" and "66%" in why and "55%" in why
    assert losses.verdict(LEG,close(90,110),{"why":"line moved","line_better":False})[0]=="market knew more"

def test_how_far_a_leg_was_from_winning():
    assert losses.short({**LEG,"sport":"soccer"},1,1)==0
    assert losses.short({**LEG,"market":"handicap","line":-5.5},100,96)==1.5
    assert losses.short({**LEG,"market":"total","side":"over","line":2.5},1,1)==0.5
    assert losses.result_words({**LEG,"sport":"soccer","market":"total","side":"over","line":2.5},1,1)=="Ended with 2 goals against a line of 2.5"

def test_a_group_losing_more_than_luck_covers_becomes_a_rule_awaiting_approval():
    rows=[{"chance":0.7,"won":0}]*60+[{"chance":0.7,"won":1}]*60
    g=losses.group(rows)
    # 120 picks at 70% should lose 36; 60 lost is 24 over, and luck covers about 10.
    assert g["verdict"]=="losing more than its chances" and g["over"]==24
    groups={"market":{"basketball winner":g},"competition":{},"sport":{},"band":{}}
    p=losses.proposals(groups,{})
    assert p[0]["id"]=="hold-market-basketball winner" and p[0]["state"]=="awaiting your approval"
    assert losses.proposals(groups,{"hold-market-basketball winner":{"decision":"rejected","on":"2026-12-20"}})[0]["state"]=="rejected"

def test_small_or_even_groups_are_not_proposed():
    few=losses.group([{"chance":0.7,"won":0}]*5)
    even=losses.group([{"chance":0.7,"won":1}]*70+[{"chance":0.7,"won":0}]*30)
    assert losses.proposals({"market":{"a":few,"b":even},"competition":{},"sport":{},"band":{}},{})==[]

def test_an_approved_rule_holds_the_legs_it_names(tmp_path):
    f=tmp_path/"rules.json"
    f.write_text(json.dumps({"rules":{"hold-market-basketball winner":{"decision":"approved","on":"2026-12-20"},
                                      "hold-band-60%-70%":{"decision":"rejected"},"hold-competition-tur.1":{"decision":"approved","on":"2026-12-21"}}}))
    ok=rules.approved(str(f))
    assert set(ok)=={"hold-market-basketball winner","hold-competition-tur.1"}
    assert rules.held_by({"sport":"basketball","market":"winner","competition":"nba"},0.7,ok)=="held by rule hold-market-basketball winner, approved 2026-12-20"
    assert rules.held_by({"sport":"soccer","market":"winner","competition":"tur.1"},0.7,ok).startswith("held by rule hold-competition-tur.1")
    assert rules.held_by({"sport":"soccer","market":"winner","competition":"eng.1"},0.65,ok) is None
    band={"hold-band-60%-70%":{"decision":"approved","on":"x"}}
    assert rules.held_by({"sport":"soccer","market":"total","competition":"eng.1"},0.65,band) and not rules.held_by({"sport":"soccer","market":"total","competition":"eng.1"},0.75,band)

def test_closing_summary_uses_only_matching_prices():
    data=losses.build([LEG,LEG|{"id":"2"}],{"1":close(100,99,h=1.4),"2":close(85,100)|{"o":None}})
    summary=data["closing"]
    assert summary["matched"]==summary["better"]==1 and summary["finished"]==2
    assert summary["recent"][0]["closing"]==1.4 and summary["recent"][0]["published"]==1.5
