import json,os,sys,datetime as dt
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import review

def leg(i,market="winner",side="home",line=None,price=1.5,chance=0.65,sport="soccer",pick="A to win"):
    return {"id":str(i),"sport":sport,"competition":"x","kickoff":"2026-11-29T15:00Z","home":"A","away":"B","market":market,"side":side,
            "line":line,"pick":pick,"price":price,"chance":chance,"held_because":[],"market_usable":True}

def weekly(legs,built="2026-11-29T05:00+00:00"):
    s={"legs":len(legs),"combined_price":1.5**len(legs),"chance_all_win":0.65**len(legs),"expected_return":0.9,"picks":legs}
    return {"built":built,"window":["2026-11-29","2026-12-05"],"rules":{"min_leg":0.6,"min_price":1.05},
            "tabs":{"mix":{"slips":{"ten":s,"long":None},"rows":[{"legs":legs}]}}}

def test_archive_once_a_day_and_settle(tmp_path):
    w=tmp_path/"w.json"; w.write_text(json.dumps(weekly([leg(1),leg(2),leg(3,"total","over",2.5,pick="Over 2.5")])))
    assert review.archive(str(w),directory=str(tmp_path/"a"))
    w.write_text(json.dumps(weekly([leg(1,price=3.0)])))
    assert review.archive(str(w),directory=str(tmp_path/"a")) is None        # the first run of the day is the record
    res={"1":(2,0,"FT"),"2":(0,0,"FT"),"3":(2,1,"FT")}
    out=review.report(dt.date(2026,11,30),str(tmp_path/"a"),res)
    assert out["legs"]["all"]=={"settled":3,"won":2,"expected":1.95,"profit":-0.0}
    assert out["legs"]["by_market"]["total"]["won"]==1
    assert out["slips"]==[{"tab":"mix","kind":"ten","settled":1,"won":0,"expected":0.27,"profit":-1}]

def test_a_leg_counts_once_from_its_first_day(tmp_path):
    for day,price in (("2026-11-28",1.8),("2026-11-29",1.4)):
        p=tmp_path/f"{day}.json"; p.write_text(json.dumps(weekly([leg(1,price=price)],built=f"{day}T05:00")))
        review.archive(str(p),directory=str(tmp_path/"a"))
    out=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{"1":(1,0,"FT")})
    assert out["legs"]["all"]["settled"]==1 and out["legs"]["all"]["profit"]==0.8

def test_new_pages_archive_their_best_slips_by_size(tmp_path):
    w=weekly([leg(1),leg(2)]); s=w["tabs"]["mix"]["slips"]["ten"]
    w["tabs"]["mix"]["slips"]={"best":[s],"by_size":{},"min_return":1.0,"ten":s,"long":None}
    p=tmp_path/"w.json"; p.write_text(json.dumps(w))
    rec=json.load(open(review.archive(str(p),directory=str(tmp_path/"a"))))
    assert list(rec["slips"]["mix"])==["double","ten"]

def test_unfinished_games_wait(tmp_path):
    w=tmp_path/"w.json"; w.write_text(json.dumps(weekly([leg(1)])))
    review.archive(str(w),directory=str(tmp_path/"a"))
    out=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{})
    assert out["legs"]["pending"]==1 and out["legs"]["all"]["settled"]==0 and out["slips"]==[]

def test_the_same_slip_on_two_pages_counts_once(tmp_path):
    w=weekly([leg(1),leg(2)])
    w["tabs"]["soccer"]={"slips":{"ten":w["tabs"]["mix"]["slips"]["ten"],"long":None},"rows":[]}
    p=tmp_path/"w.json"; p.write_text(json.dumps(w))
    review.archive(str(p),directory=str(tmp_path/"a"))
    out=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{"1":(2,0,"FT"),"2":(0,1,"FT")})
    assert out["distinct_slips"]["settled"]==1 and out["distinct_slips"]["won"]==0
    assert [s["tabs"] for s in out["recent_slips"]]==[["mix","soccer"]]
    # Each page's own row still shows the slip it built.
    assert [(s["tab"],s["settled"]) for s in out["slips"]]==[("mix",1),("soccer",1)]

def test_picks_are_checked_against_what_their_price_needs():
    rows=[{"price":2.0,"chance":0.6,"result":"won"}]*60+[{"price":2.0,"chance":0.6,"result":"lost"}]*40
    a=review._against(rows)
    # 100 picks at 2.0 need 50 wins; 60 is 10 ahead, and luck covers 2*sqrt(100*0.25)=10, so not yet beyond it.
    assert (a["settled"],a["won"],a["price"],a["luck"],a["gap"],a["profit"])==(100,60,50.0,10.0,10.0,20.0)
    assert a["verdict"]=="level with the price"
    more=review._against(rows+[{"price":2.0,"chance":0.6,"result":"won"}]*5)
    assert more["verdict"]=="beating the price"
    assert review._against(rows[:30])["verdict"]=="too early"
    assert review._against([{"price":2.0,"chance":0.5,"result":"void"}])=={"settled":0}
    assert review._against([{"price":2.0,"chance":0.5,"priced_chance":0.48,"result":"won"}])["market"]==0.48

def test_legs_held_only_by_the_local_press_are_scored_apart(tmp_path):
    held={**leg(2),"held_because":["local press, fan unrest: Juventus fischiata (ANSA)"]}
    cold={**leg(3),"held_because":["backed side cold","local press, crisis: x (ANSA)"]}
    w=tmp_path/"w.json"; s=weekly([leg(1)]); s["tabs"]["mix"]["rows"]=[{"legs":[leg(1),held,cold]}]
    w.write_text(json.dumps(s))
    review.archive(str(w),directory=str(tmp_path/"a"))
    rec=json.load(open(next((tmp_path/"a").iterdir())))
    assert [l["id"] for l in rec["legs"]]==["1"] and [l["id"] for l in rec["press_held"]]==["2"]
    out=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{"1":(1,0,"FT"),"2":(0,1,"FT")})
    assert out["legs"]["all"]["settled"]==1
    assert out["press_held"]["settled"]==1 and out["press_held"]["won"]==0 and out["press_held"]["profit"]==-1

def test_archive_payout_targets_skips_unavailable(tmp_path):
    w=weekly([leg(1),leg(2)])
    slips=w["tabs"]["mix"]["slips"]
    slips["targets"]={"2":slips["ten"],"3":None}
    w["tabs"]["mix"]["daily"]={"slips":{"targets":slips["targets"]}}
    path=tmp_path/"w.json"
    path.write_text(json.dumps(w))
    review.archive(str(path),directory=str(tmp_path/"a"))
    rec=json.loads((tmp_path/"a"/"2026-11-29.json").read_text())
    assert rec["slips"]["mix"]["Weekly 2× target"]["price"]==2.25
    assert rec["slips"]["mix"]["Daily 2× target"]["price"]==2.25
    assert not any("3×" in k for k in rec["slips"]["mix"])
    report=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{"1":(1,0,"FT"),"2":(1,0,"FT")})
    assert [s["tabs"] for s in report["recent_slips"]]==[["mix"]]
    assert {s["kind"] for s in report["slips"]}=={"Weekly ten","Daily 2× target","Weekly 2× target"}

def test_combined_windows_track_separately_but_count_once(tmp_path):
    w=weekly([leg(1),leg(2)])
    tab=w["tabs"]["mix"]
    tab["slips"]={"combined":tab["slips"]["ten"]}
    tab["daily"]={"slips":tab["slips"]}
    path=tmp_path/"w.json"
    path.write_text(json.dumps(w))
    review.archive(str(path),directory=str(tmp_path/"a"))
    report=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{"1":(0,1,"FT")})
    assert report["distinct_slips"]["settled"]==1
    assert {(s["kind"],s["won"]) for s in report["slips"]}=={(period+" 70%+ Combined Confidence",0) for period in ("Daily","Weekly")}

def test_performance_windows_dedup_and_confidence_boundaries(tmp_path):
    for day,chance in (("2026-12-31",.7),("2026-12-25",.75),("2026-12-24",.8),("2026-12-02",.69),("2026-12-01",.8)):
        w=weekly([leg(1),leg(2,sport="basketball")])
        tab=w["tabs"]["mix"]
        tab["slips"]["ten"]["chance_all_win"]=chance
        tab["daily"]={"slips":tab["slips"]}
        path=tmp_path/"w.json"
        path.write_text(json.dumps(w))
        review.archive(str(path),day,directory=str(tmp_path/"a"))
    def results(res):
        return review.report(dt.date(2026,12,31),str(tmp_path/"a"),res)["performance"]
    assert results({"1":(0,1,"FT")})["Lifetime"]["all"]["settled"]==0
    windows=results({"1":(0,1,"FT"),"2":(1,0,"FT")})
    assert [windows[k]["all"]["settled"] for k in ("7 days","30 days","Lifetime")]==[2,4,5]
    week=windows["7 days"]
    assert week["all"]=={"settled":2,"won":0,"expected":1.45,"profit":-2}
    assert set(week["confidence"])=={"70–<75%","75–<80%"}
    assert week["sport"]["Mixed"]==week["competition"]["x"]==week["category"]["Daily ten"]==week["category"]["Weekly ten"]==week["all"]

def test_opening_matches_exact_line_before_kickoff_only(tmp_path):
    import weekly as picks
    for day,chance in (("2026-11-27",.75),("2026-11-28",.8)):
        (tmp_path/(day+".json")).write_text(json.dumps({"built":day+"T08:00+00:00","legs":[leg(1,chance=chance),leg(2),leg(3)]}))
    legs=[leg(1,chance=.85),leg(2,line=1),leg(3)|{"kickoff":"2026-11-29T13:00Z"}]
    picks.attach_opening(legs,dt.datetime.fromisoformat("2026-11-29T13:00+00:00"),str(tmp_path))
    assert legs[0]["opening"]=={"chance":.75,"day":"2026-11-27"}
    assert legs[0]["chance"]==.85 and not any("opening" in l for l in legs[1:])

def test_special_picks_archive_only_offered_stakes(tmp_path):
    w=weekly([leg(1),leg(2)])
    tab=w["tabs"]["mix"]
    tab["slips"]={"millionaire":{"1000":tab["slips"]["ten"]}}
    tab["daily"]={"slips":{}}
    path=tmp_path/"w.json"
    path.write_text(json.dumps(w))
    review.archive(str(path),directory=str(tmp_path/"a"))
    report=review.report(dt.date(2026,11,30),str(tmp_path/"a"),{"1":(0,1,"FT"),"2":(1,0,"FT")})
    assert list(report["performance"]["Lifetime"]["category"])==["Weekly Millionaire Picks $1,000"]

def test_scores_pair_identical_samples_and_require_both_halves_for_flags():
    win={"day":"2026-12-02","price":1.25,"chance":.8,"priced_chance":.6,"result":"won"}
    loss=win|{"day":"2026-12-01","result":"lost"}
    scores=review._forecast_scores([win,loss|{"priced_chance":None},win|{"result":"pending"}])
    assert scores["n"]==1 and round(scores["model"],3)==.04 and round(scores["market"],3)==.16
    assert not review._calibration([loss]*99).get("below_forecast")
    assert not review._calibration([loss]*50+[win]*50).get("below_forecast")
    assert review._calibration([loss]*80+[win]*20)["below_forecast"]

def test_miss_counts_exclude_singles_and_unfinished_slips():
    def row(*outcomes):
        return {"day":"2026-12-29","price":2,"chance":.4,"result":"lost",
                "picks":[{"result":o,"competition":"nba","sport":"basketball"} for o in outcomes]}
    data=review._performance([row("lost"),row("lost","won"),row("lost","lost"),row("lost","pending")],{},dt.date(2026,12,29))["7 days"]
    assert data["multi_losses"]==2 and data["one_miss"]==1
    assert data["by_size"]["2"]["settled"]==2

def test_recommendation_history_only_counts_recorded_skips():
    key=("mix","Daily double")
    days=[f"2026-12-{day:02d}" for day in [1,21,22,23,24,25]]
    outcomes=["won","lost","lost","won","pending"]
    rows=[{"day":day,"result":result,"chance":.5,"price":2,"picks":[{"result":result}]}
          for day,result in zip(days,outcomes)]
    publications={key:{day:i<5 for i,day in enumerate(days)}}
    windows=review.recommendation_history({key:rows},publications,dt.date(2026,12,25))["mix"]["Daily double"]
    assert windows["7"]==dict(qualified=4,skipped=1,settled=3,won=1,expected=1.5,profit=-1,longest=2)
    assert windows["30"]["settled"]==windows["90"]["settled"]==4
