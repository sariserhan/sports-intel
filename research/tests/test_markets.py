import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import math
from markets import Calibration,cal_market,fair_three,goals,legs,settle,MIN_TESTED
import slip

SOCCER={"H":1.5,"D":4.2,"A":6.5,"line":2.5,"over":1.8,"under":2.0,"hcap":0.5,"hcap_home":1.1,"hcap_away":6.5}
NBA={"H":1.4,"A":3.0,"line":221.5,"over":1.9,"under":1.9,"hcap":-7.5,"hcap_home":1.9,"hcap_away":1.9}

def by(ls): return {(l["market"],l["side"]):l for l in ls}

def test_soccer_half_goal_handicap_is_double_chance():
    ls=by(legs("soccer",SOCCER,"A","B"))
    assert ls[("double_chance","home")]["label"]=="A or draw" and ("handicap","home") not in ls
    assert not ls[("double_chance","home")].get("est")
    assert ls[("double_chance","away")]["est"]          # the handicap only prices one side; the other is estimated

def test_football_offers_the_draw_and_estimates_what_espn_does_not_price():
    ls=by(legs("soccer",{**SOCCER,"line":3.5},"A","B"))
    ph,pd,pa=fair_three(SOCCER)
    assert ls[("winner","draw")]["price"]==4.2 and abs(ls[("winner","draw")]["chance"]-pd)<1e-9
    assert abs(ls[("double_chance","away")]["chance"]-(pa+pd))<1e-9
    assert abs(ls[("btts","yes")]["chance"]+ls[("btts","no")]["chance"]-1)<1e-9
    over=[l for l in legs("soccer",{**SOCCER,"line":3.5},"A","B") if l["market"]=="total" and l["line"]==2.5]
    assert len(over)==2 and all(l["est"] for l in over)          # 2.5 goals although the bookmaker's line is 3.5
    assert not [l for l in legs("soccer",SOCCER,"A","B") if l.get("est") and l["market"]=="total"]   # the real 2.5 is kept instead
    assert cal_market(ls[("btts","yes")])=="btts_est" and cal_market(ls[("winner","draw")])=="winner"
    assert all(l["price"]>1 for l in ls.values())
    assert not [l for l in legs("basketball",NBA,"A","B") if l.get("est")]

def test_goals_reproduce_the_prices_they_came_from():
    lh,la=goals(0.6,0.15,2.5,0.55)
    mu=lh+la
    assert abs((1-math.exp(-mu)*(1+mu+mu*mu/2))-0.55)<1e-6 and lh>la

def test_every_market_of_an_nba_game():
    ls=by(legs("basketball",NBA,"A","B"))
    assert set(ls)=={("winner","home"),("winner","away"),("handicap","home"),("handicap","away"),("total","over"),("total","under")}
    assert ls[("handicap","away")]["label"]=="B +7.5" and ls[("total","over")]["label"]=="Over 221.5 points"
    assert abs(ls[("winner","home")]["chance"]+ls[("winner","away")]["chance"]-1)<1e-9

def test_settling():
    h={"market":"handicap","side":"home","line":-7.5}
    assert settle(h,110,100)==1 and settle(h,105,100)==0
    assert settle({"market":"handicap","side":"home","line":-3.0},103,100) is None
    assert settle({"market":"total","side":"over","line":2.5},2,1)==1 and settle({"market":"total","side":"under","line":2.5},2,1)==0
    dc={"market":"double_chance","side":"home","line":0.5}
    assert settle(dc,1,1)==1 and settle(dc,0,1)==0

def test_settling_the_draw_and_both_teams_to_score():
    d={"market":"winner","side":"draw"}
    assert settle(d,1,1)==1 and settle(d,2,1)==0 and settle(d,2,2,"AET")==1
    y,n={"market":"btts","side":"yes"},{"market":"btts","side":"no"}
    assert settle(y,1,1)==1 and settle(y,2,0)==0 and settle(n,2,0)==1 and settle(y,1,1,"AET") is None

def test_football_settles_on_ninety_minutes():
    w={"market":"winner","side":"home"}
    assert settle(w,2,1,"AET")==0 and settle(w,1,1)==0
    assert settle({"market":"double_chance","side":"away","line":0.5},2,1,"FT-Pens")==1
    assert settle({"market":"total","side":"over","line":2.5},3,1,"AET") is None

def test_an_nfl_tie_is_a_push():
    assert settle({"market":"winner","side":"home"},20,20,None,"football") is None

def test_calibration_moves_a_chance_toward_what_happened():
    cal=Calibration()
    for i in range(1000): cal.add("soccer","total",0.70,1 if i<600 else 0)   # priced 70%, won 60%
    assert 0.6<cal.adjust("soccer","total",0.71)<0.70
    v=cal.verdict("soccer","total")
    assert v["usable"] and "lowered" in v["why"]
    assert cal.refuses("soccer","total",0.72) and cal.refuses("soccer","total",0.9) is None

def test_calibration_never_raises_a_chance():
    cal=Calibration()
    for i in range(1000): cal.add("soccer","winner",0.70,1 if i<800 else 0)   # won more than priced
    assert cal.adjust("soccer","winner",0.70)==0.70

def test_a_well_priced_market_is_usable():
    cal=Calibration()
    for i in range(MIN_TESTED+100): cal.add("hockey","winner",0.75,1 if i%4 else 0)
    assert cal.verdict("hockey","winner")["usable"]

def test_too_few_legs_is_not_usable():
    cal=Calibration(); cal.add("baseball","total",0.6,1)
    assert not cal.verdict("baseball","total")["usable"]

def leg(i,c,p,comp="x"): return {"id":str(i),"chance":c,"price":p,"competition":comp,"kickoff":"2026-12-05","market":"winner"}

def test_one_leg_per_game():
    ls=[leg(1,0.9,1.5),leg(1,0.9,1.5),leg(2,0.8,1.5)]
    s=slip.best_of(ls,2,2.0)
    assert sorted(l["id"] for l in s)==["1","2"]

def test_slips_offer_only_what_returns_at_least_one():
    # Every leg returns under 1 (chance x price), as at the price the chance came from: nothing offered,
    # but by_size still says how far short each size fell.
    ls=[leg(i,0.6,1.6) for i in range(5)]
    out=slip.slips(ls)
    assert out["best"]==[] and out["by_size"][1]["expected_return"]==0.96 and out["by_size"][3]["expected_return"]<0.9

def test_slips_take_the_best_return_one_leg_per_game():
    ls=[leg(1,0.7,1.5),leg(1,0.7,1.6),leg(2,0.6,1.75),leg(3,0.5,1.6)]
    out=slip.slips(ls)
    assert [s["legs"] for s in out["best"]]==[1,2]
    assert out["best"][0]["picks"][0]["price"]==1.6
    assert sorted(l["id"] for l in out["best"][1]["picks"])==["1","2"]
    assert max(out["by_size"])<=slip.BEST_LEGS

def test_the_ten_slip_is_kept_as_an_option():
    # Every leg returns under 1 (0.95 x 1.04, 0.55 x 1.75): no best slip, but the 10x option is built.
    ls=[leg(i,0.95,1.04) for i in range(30)]+[leg(100+i,0.55,1.75) for i in range(5)]
    out=slip.slips(ls,target=10.0)
    assert out["best"]==[] and out["ten"] and out["ten"]["combined_price"]>=10
    assert out["ten"]["expected_return"]<1 and out["ten_sizes"]
    if out["long"]:
        assert out["long"]["legs"]>out["ten"]["legs"] and out["long"]["chance_all_win"]>=0.8*out["ten"]["chance_all_win"]

def test_slips_respect_the_competition_cap():
    ls=[leg(1,0.7,1.6,"a"),leg(2,0.7,1.6,"a"),leg(3,0.6,1.7,"b")]
    s=slip.best_return(ls,2,cap=1)
    assert sorted(l["competition"] for l in s)==["a","b"]

def test_sure_takes_the_likeliest_winner_of_each_game_never_the_draw():
    ls=[leg(1,0.88,1.12),leg(1,0.75,1.3)|{"market":"double_chance"},leg(2,0.71,1.36),leg(3,0.65,1.5),
        leg(4,0.8,1.2)|{"side":"draw"},leg(5,0.9,1.08,"y"),leg(6,0.85,1.15,"y")]
    out=slip.sure(ls,cap=None,sizes=(2,3))
    assert [l["id"] for l in out["legs"]]==["5","1","6","2"]
    assert out["slips"][2]["chance_all_win"]==round(0.9*0.88,4)
    assert out["slips"][3]["legs"]==3

def test_sure_respects_the_competition_cap():
    ls=[leg(1,0.9,1.1,"a"),leg(2,0.89,1.1,"a"),leg(3,0.8,1.2,"b")]
    assert [l["id"] for l in slip.sure(ls,cap=1)["legs"]]==["1","3"]

def test_payout_targets_use_distinct_games_and_retain_the_competition_cap():
    legs=[leg(1,.8,1.5),leg(1,.78,1.6),leg(2,.72,1.5),leg(3,.70,1.5,"y")]
    targets=slip.slips(legs,cap=2)["targets"]
    assert targets["2"]["combined_price"]==2.25
    assert targets["3"]["combined_price"]==3.38
    for s in targets.values():
        assert len({l["id"] for l in s["picks"]})==s["legs"]
        assert max(s["by_competition"].values())<=2
    assert slip.slips(legs,cap=1)["targets"]["3"] is None
    assert slip.slips(legs,max_legs=2)["targets"]["3"] is None

def test_payout_targets_dont_round_up_or_repeat_the_same_slip():
    assert slip.slips([leg(1,.8,1.499)])["targets"]=={"1.5":None,"2":None,"3":None}
    assert slip.slips([leg(1,.8,1.999)])["targets"]["2"] is None
    targets=slip.slips([leg(1,.7,3)])["targets"]
    assert targets["2"] is None and targets["3"]["combined_price"]==3

def test_daily_targets_use_eastern_kickoffs_and_exclude_started_games():
    import datetime as dt
    now=dt.datetime.fromisoformat("2026-12-29T15:00:00+00:00")
    times=["2026-12-29T15:00Z","2026-12-29T23:00Z","2026-12-30T04:59Z","2026-12-30T05:00Z"]
    legs=[leg(i,.71,1.5)|{"kickoff":t} for i,t in enumerate(times)]
    daily=slip.slips(slip.daily_legs(legs,"2026-12-29",now),4)["targets"]
    assert [l["id"] for l in daily["2"]["picks"]]==["1","2"]
    assert daily["3"] is None
    assert slip.slips(legs[1:])["targets"]["3"] is not None

def test_daily_targets_summer_midnight_and_early_build():
    import datetime as dt
    now=dt.datetime.fromisoformat("2026-07-01T03:30:00+00:00")
    times=["2026-07-01T03:59Z","2026-07-01T04:00Z","2026-07-02T03:59Z","2026-07-02T04:00Z"]
    legs=[leg(i,.71,1.5)|{"kickoff":t} for i,t in enumerate(times)]
    daily=slip.slips(slip.daily_legs(legs,"2026-07-01",now),4)["targets"]
    assert [l["id"] for l in daily["2"]["picks"]]==["1","2"]

def test_only_confident_lower_target_survives():
    targets=slip.slips([leg(1,.72,1.5),leg(2,.699,2),leg(3,.68,3)])["targets"]
    assert targets["1.5"]["combined_price"]==1.5
    assert not targets["2"] and not targets["3"]
    assert not any(slip.slips([leg(i,.7,1.11) for i in range(8)])["targets"].values())

def test_daily_and_weekly_surest_never_pad_with_weak_or_duplicate_games():
    import datetime as dt
    now=dt.datetime.fromisoformat("2026-12-29T15:00:00+00:00")
    today=[leg(i,.78,1.2) for i in range(5)]+[leg(0,.81,1.2),leg(9,.69,1.5)]
    pool=[l|{"kickoff":"2026-12-29T20:00Z"} for l in today]
    pool.extend(leg(i,.82,1.2)|{"kickoff":"2026-12-30T20:00Z"} for i in range(5,8))
    assert set(slip.sure(slip.daily_legs(pool,"2026-12-29",now),8)["slips"])=={3,5}
    assert set(slip.sure(pool,8)["slips"])=={3,5,8}
    assert not slip.slips([leg(1,.8,1.2499)])["best"]

def test_only_long_shots_can_use_65_percent_legs():
    pool=[leg(i,.65,1.6) for i in range(5)]+[leg(6,.95,1.05),leg(7,.6499,10)]
    out=slip.recommended_slips(pool)
    assert out["ten"]["legs"]==5 and out["long"]["legs"]==6
    assert all(l["chance"]>=.65 for l in out["long"]["picks"])
    assert not out["best"] and not any(out["targets"].values())
    assert not slip.recommended_slips(pool[1:])["ten"]
    assert not slip.recommended_slips(pool,cap=4)["ten"]
    assert slip.recommended_slips([leg(1,.70,1.5)])["targets"]["1.5"]

def test_combined_floor_before_rounding_and_no_padding():
    assert slip.recommended_slips([leg(1,.99,1.1)])["combined"] is None
    assert slip.combined_confidence([leg(1,.95,1.1),leg(1,.96,1.2)]) is None
    assert slip.combined_confidence([leg(1,.8,1.2),leg(2,.87499,1.1)]) is None
    assert slip.combined_confidence([leg(1,.8,1.2),leg(2,.875,1.1)])["chance_all_win"]==.7

def test_combined_payout_matches_exhaustive_search():
    import itertools,math,random
    rng=random.Random(42)
    for cap in (1,2,None):
        for _ in range(20):
            pool=[leg(i,rng.uniform(.78,.99),rng.uniform(1.05,1.35),str(i%3)) for i in range(6) for _ in range(2)]
            valid=[s for n in range(2,5) for s in itertools.combinations(pool,n)
                   if len({l["id"] for l in s})==n and slip.chance(s)>=.70
                   and (not cap or max(slip.Counter(l["competition"] for l in s).values())<=cap)]
            price=lambda s:math.prod(l["price"] for l in s)
            result=slip.combined_confidence(pool,cap,max_legs=4)
            if not valid: assert result is None
            else:
                assert slip.chance(result["picks"])>=.70
                assert math.isclose(price(result["picks"]),max(map(price,valid)))

def test_millionaire_scenarios_are_independent_and_skip_weak_or_repeated_legs():
    pool=[leg(i,.65,1.55,str(i//4))|{"market_usable":True,"sport":"soccer","home":f"H{i}","away":f"A{i}"} for i in range(22)]
    picks=slip.millionaire_picks(pool,cap=4)
    assert set(picks)=={"100","1000","10000"}
    for stake,s in picks.items():
        assert s["combined_price"]*int(stake)>=1_000_000
        assert s["chance_all_win"]==slip.chance(s["picks"])
        assert s["expected_return"]>1 and max(s["by_competition"].values())<=4
    assert set(slip.millionaire_picks(pool[:11]))=={"10000"}
    assert not slip.millionaire_picks(pool,cap=1)
    assert not slip.millionaire_picks(pool,max_legs=10)
    for change in ({"home":"h0"},{"id":"0"},{"chance":.649},{"price":1.53},{"estimated":True},
                   {"market_usable":False},{"held_because":["injury"]}):
        assert not slip.millionaire_picks(pool[:10]+[pool[10]|change])
    assert slip.millionaire_picks([pool[0]|{"price":10},pool[1]|{"price":10}])["10000"]["combined_price"]==100
    assert not slip.millionaire_picks([pool[0]|{"price":9.99},pool[1]|{"price":10}])
