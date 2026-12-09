import math,os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),"..","analyst"))
import features as F

def m(i,date,h,a,hs,as_):
    return {"id":str(i),"date":date,"hid":h,"aid":a,"hs":hs,"as":as_}

def st(shots,sot,passes,tackles,inter,fouls):
    return {"totalShots":shots,"shotsOnTarget":sot,"totalPasses":passes,"accuratePasses":passes*0.8,"totalTackles":tackles,
            "interceptions":inter,"foulsCommitted":fouls,"possessionPct":50.0,"totalLongBalls":passes*0.1,"totalCrosses":10}

def xi(prefix,n=11): return [[f"{prefix}{k}","M",k+1] for k in range(n)]

def test_shapes_of_formations():
    assert F.shape("3-5-2")=={"back3":1.0,"two_up":1.0,"lone":0.0}
    assert F.shape("5-4-1")["back3"]==1.0 and F.shape("4-2-3-1")=={"back3":0.0,"two_up":0.0,"lone":1.0}
    assert F.shape("4-4-2")["two_up"]==1.0 and F.shape("x")is None

def test_pressing_is_opponent_passes_per_defensive_action():
    g=F.per_game(st(15,6,400,20,10,10),st(8,2,500,15,5,12),2,0)
    assert g["press"]==500/40 and abs(g["xg_for"]-(0.3*6+0.04*9))<1e-9 and g["tempo"]==23

def test_a_game_never_sees_its_own_result_or_line_up():
    ms=[m(1,"2026-01-01T15:00Z","A","B",3,0),m(2,"2026-01-08T15:00Z","A","B",0,0)]
    tac={"1":{"f":{"home":"3-5-2","away":"4-4-2"},"xi":{"home":xi("a"),"away":xi("b")},"st":{"home":st(15,6,400,20,10,10),"away":st(8,2,500,15,5,12)}},
         "2":{"f":{"home":"4-4-2","away":"4-4-2"},"xi":{"home":xi("z"),"away":xi("b")},"st":{"home":st(1,1,100,1,1,1),"away":st(1,1,100,1,1,1)}}}
    out=list(F.walk(ms,tac))
    _,h1,a1=out[0]
    assert h1["elo"]==1500 and h1["gf"] is None and h1["back3"] is None and h1["xi_regulars"] is None
    _,h2,a2=out[1]
    assert h2["elo"]>1500 and h2["gf"]==3 and h2["back3"]==1.0 and h2["xg_for"]==0.3*6+0.04*9

def test_the_expected_eleven_and_its_regulars():
    t=F.Team()
    for k in range(4): t.xis.append({f"p{j}" for j in range(11)}); t.formations.append("4-3-3")
    t.xis.append({f"p{j}" for j in range(10)}|{"new"}); t.formations.append("3-5-2")
    xi,form=F.predicted(t)
    assert set(xi)=={f"p{j}" for j in range(11)} and form=="4-3-3"
    assert abs(F.regulars(t,xi)-(10+0.8))<1e-9
    assert F.regulars(t,[f"q{j}" for j in range(11)])==0

def test_player_threat_and_a_sent_off_player_left_out():
    assert abs(F.threat([1,1,4,2,0,0])-(0.6+0.08+0.15+0.1))<1e-9
    ms=[m(i,f"2026-01-0{i}T15:00Z","A",f"O{i}",1,0) for i in range(1,6)]
    tac={str(i):{"f":{"home":"4-4-2"},"xi":{"home":xi("a"),"away":xi(f"x{i}")},"st":{},"sub":{},"ps":{"home":{"a0":[1,0,5,3,0,1 if i==4 else 0,0]}}} for i in range(1,5)}
    out=list(F.walk(ms,tac))
    _,h4,_=out[3]; _,h5,_=out[4]
    # a0 (the only one with shots) was sent off in game 4: the expected eleven for game 5 leaves him
    # out, so it has fewer regulars and less threat than before game 4.
    assert h4["pred_regulars"]==11 and h5["pred_regulars"]<11 and h5["pred_att"]<h4["pred_att"]

import predict as P

def test_goal_markets_from_expected_goals():
    g=P.goals_markets(1.5,1.0)
    assert abs(g["btts"]-(1-math.exp(-1.5))*(1-math.exp(-1.0)))<1e-9
    assert 0.45<g["over25"]<0.47 and g["score"]=="1-0"

def test_the_scoreboard_puts_the_analyst_beside_the_bookmakers():
    log={"1":{"kickoff":"x","early":{"p":[0.5,0.3,0.2]},"confirmed":{"p":[0.6,0.25,0.15]},"market":[0.4,0.3,0.3],"result":0},
         "2":{"kickoff":"x","early":{"p":[0.2,0.3,0.5]},"result":1},
         "3":{"kickoff":"x","early":{"p":[0.2,0.3,0.5]}}}
    r=P.scoreboard(log)
    assert r["analyst"]["games"]==2 and abs(r["analyst"]["log_loss"]-(-(math.log(0.6)+math.log(0.3))/2))<1e-4
    assert r["head_to_head"]=={"games":1,"analyst":round(-math.log(0.6),4),"bookmakers":round(-math.log(0.4),4)}

def test_injury_headlines_take_a_player_out_until_he_is_back():
    import datetime as dt
    now=dt.datetime(2026,12,5,6,0,tzinfo=dt.timezone.utc)
    meta={"1":["Michael Olise","F"],"2":["Harry Kane","F"],"3":["Joao Silva","D"]}
    log={"a":{"t":"Bayern, Olise verletzt: Ausfall für zwei Wochen","p":"kicker","at":"2026-12-03T10:00Z","u":"a"},
         "b":{"t":"Kane injury scare in training","p":"BBC","at":"2026-12-02T10:00Z","u":"b"},
         "c":{"t":"Kane back in training for Bayern","p":"BBC","at":"2026-12-04T10:00Z","u":"c"},
         "d":{"t":"Silva injured for Benfica","p":"Record","at":"2026-12-04T10:00Z","u":"d"}}
    out=P.reported_out("Bayern Munich",{"1","2","3"},meta,log,now,common={"silva"})
    assert list(out)==["1"] and out["1"]["p"]=="kicker"

def test_a_player_who_has_played_since_the_headline_is_not_out():
    import datetime as dt
    now=dt.datetime(2026,12,9,6,0,tzinfo=dt.timezone.utc)
    meta={"1":["Luis Diaz","F"],"2":["Michael Olise","F"]}
    log={"a":{"t":"Bayern: Diaz verletzt, Ausfall droht","p":"kicker","at":"2026-12-03T10:00Z","u":"a"},
         "b":{"t":"Olise injury blow after Saturday's game","p":"BBC","at":"2026-12-07T10:00Z","u":"b"}}
    # Diaz started on 6 Dec, after his headline: back. Olise was hurt in that game: the headline is later, so still out.
    played={"1":"2026-12-06T17:30Z","2":"2026-12-06T17:30Z"}
    out=P.reported_out("Bayern Munich",{"1","2"},meta,log,now,common=set(),played=played)
    assert list(out)==["2"]
    assert list(P.reported_out("Bayern Munich",{"1","2"},meta,log,now,common=set()))==["1","2"]

def test_a_team_remembers_each_players_last_game_starts_and_substitutes():
    import features as F
    xi=lambda ids:[[i,"M",n] for n,i in enumerate(ids)]
    ms=[{"id":"m1","league":"ger.1","season":2026,"date":"2026-12-01T19:30Z","hid":"A","aid":"B","home":"A","away":"B","hs":1,"as":0},
        {"id":"m2","league":"ger.1","season":2026,"date":"2026-12-06T17:30Z","hid":"B","aid":"A","home":"B","away":"A","hs":0,"as":2}]
    a=[f"a{i}" for i in range(11)]; b=[f"b{i}" for i in range(11)]
    tac={"m1":{"xi":{"home":xi(a),"away":xi(b)}},"m2":{"xi":{"home":xi(b),"away":xi(a[:10]+["a11"])},"sub":{"away":["a10"]}}}
    state={}
    list(F.walk(ms,tac,state))
    played=state["teams"]["A"].played
    assert played["a0"]=="2026-12-06T17:30Z" and played["a10"]=="2026-12-06T17:30Z" and played["a11"]=="2026-12-06T17:30Z"

def test_the_injury_is_the_player_named_nearest_its_word():
    import datetime as dt
    now=dt.datetime(2026,12,5,6,0,tzinfo=dt.timezone.utc)
    meta={"1":["Donyell Malen","F"],"2":["Wesley Franca","D"]}
    log={"a":{"t":"La Roma cade a Bologna: Malen sbaglia un rigore. E c'è l'infortunio di Franca","p":"CdS","at":"2026-12-04T22:00Z","u":"a"}}
    assert list(P.reported_out("AS Roma",{"1","2"},meta,log,now,common=set()))==["2"]

import impact as I

def test_a_player_who_makes_his_team_better_is_rated_higher():
    # Team A with "star" makes 2 chances a game, without him 1; everyone else is the same.
    ms=[]; tac={}
    for i in range(40):
        star=i%2==0
        mid=str(i); ms.append({"id":mid,"date":f"2026-0{1+i//20}-{1+i%20:02d}T15:00Z","hid":"A","aid":"B","hs":1,"as":1})
        home=[[f"a{k}","M",k+1] for k in range(10)]+[["star" if star else "spare","F",11]]
        tac[mid]={"xi":{"home":home,"away":[[f"b{k}","M",k+1] for k in range(11)]},"sub":{},"ps":{},
                  "st":{"home":{"totalShots":10,"shotsOnTarget":7 if star else 3},"away":{"totalShots":10,"shotsOnTarget":3}}}
    r=I.fit(ms,tac,"2026-04-01",lam=1.0)
    assert r["star"][0]>r["spare"][0]+0.3
    assert I.side_strength(r,["star"])[0]==r["star"][0] and I.side_strength(r,["nobody"])==(0.0,0.0)

def test_competitions_and_the_table():
    assert F.comp_type("ita.1")==0 and F.comp_type("ita.coppa_italia")==1 and F.comp_type("uefa.champions")==2
    t=F.Table()
    for k in range(6): t.add(f"t{k}",k,0)
    c=t.context("t5")
    assert c["rank"]==0 and c["gap_top"]==0 and c["progress"]==0.1
    assert t.context("t0")["rank"]==1 and t.context("nobody") is None

def test_confirmed_line_ups_redo_who_is_missing():
    # Diaz has not started the last games, so the guessed eleven leaves him out; the confirmed one has him.
    import features as F
    t=F.Team()
    regulars=[f"p{i}" for i in range(10)]
    for _ in range(8): t.xis.append(set(regulars+["diaz"])); t.long.append(set(regulars+["diaz"]))
    for _ in range(2): t.xis.append(set(regulars+["sub"])); t.long.append(set(regulars+["sub"]))
    meta={"diaz":["Luis Diaz","F"],"p0":["Harry Kane","F"]}
    ratings={"diaz":(0.5,0.1,30),"p0":(0.4,0.1,30)}
    guessed=set(regulars+["sub"])
    rows=P.key_players(t,ratings,meta,{},set(),guessed)
    # Left out of the guess but started 3 of the last 5: a doubt, not out.
    got={r["name"]:(r["missing"],r["doubt"]) for r in rows}
    assert got["Luis Diaz"]==(None,"in and out of the recent line-ups, so may not start")
    confirmed=set(regulars[1:]+["diaz","sub"])   # Diaz starts, Kane does not
    rows=P.key_players(t,ratings,meta,{},set(),confirmed,confirmed=True)
    got={r["name"]:(r["missing"],r["doubt"]) for r in rows}
    assert got["Luis Diaz"]==(None,None)
    assert got["Harry Kane"]==("not in the confirmed starting eleven (may come on)",None)

def test_a_key_player_who_started_none_of_the_last_five_is_missing_before_line_ups():
    import features as F
    t=F.Team()
    regulars=[f"p{i}" for i in range(10)]
    for _ in range(10): t.xis.append(set(regulars+["diaz"])); t.long.append(set(regulars+["diaz"]))
    for _ in range(5): t.xis.append(set(regulars+["sub"])); t.long.append(set(regulars+["sub"]))
    rows=P.key_players(t,{"diaz":(0.5,0.1,30)},{"diaz":["Luis Diaz","F"]},{},set(),set(regulars+["sub"]))
    assert rows[0]["missing"]=="has not played any of the last 5 games" and rows[0]["doubt"] is None

def test_a_key_player_back_off_the_bench_is_doubtful_not_missing():
    # Dybala started none of the last five, but came on in the latest: fit, just not starting yet.
    import features as F
    t=F.Team()
    regulars=[f"p{i}" for i in range(10)]
    days=[f"2026-11-{d:02d}T19:00Z" for d in range(10,25)]
    for d in days[:10]: t.xis.append(set(regulars+["dybala"])); t.long.append(set(regulars+["dybala"])); t.dates.append(d)
    for d in days[10:]: t.xis.append(set(regulars+["sub"])); t.long.append(set(regulars+["sub"])); t.dates.append(d)
    t.played={"dybala":days[-1]}
    rows=P.key_players(t,{"dybala":(0.5,0.1,30)},{"dybala":["Paulo Dybala","F"]},{},set(),set(regulars+["sub"]))
    assert rows[0]["missing"] is None and rows[0]["doubt"]=="came on as a substitute lately, so may not start"
