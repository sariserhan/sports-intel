import os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import matchup, reliability, weekly

def g(id,date,hid,aid,hs,as_,league="tur.1"):
    return {"id":id,"league":league,"date":date,"hid":hid,"aid":aid,"hs":hs,"as":as_}

def test_a_record_against_similar_sides_uses_only_earlier_games_and_the_opponents_share_then():
    games=[]
    # C and D lose every game; B wins every game. A beats C and D at home, loses at home to B.
    for i in range(6):
        games+=[g(f"c{i}",f"2024-0{i+1}-01T12:00Z","B","C",2,0),g(f"d{i}",f"2024-0{i+1}-02T12:00Z","B","D",2,0)]
    games+=[g("a1","2024-08-01T12:00Z","A","C",3,0),g("a2","2024-08-08T12:00Z","A","D",1,1),g("a3","2024-08-15T12:00Z","A","B",0,1),
            g("a4","2024-09-01T12:00Z","A","C",2,0),g("x","2025-01-01T12:00Z","A","D",None,None)]
    st=matchup.Strength(games,True,{"tur.1"})
    r=st.similar(games[-1],"home")
    assert (r["w"],r["d"],r["l"])==(2,1,0) and r["share"]<0.2   # the loss to B is not a side like D
    assert st.similar(g("y","2024-08-09T12:00Z","A","D",None,None),"home")["n"]==2   # games before kickoff only
    assert matchup.Strength(games,True,{"eng.1"}).similar(games[-1],"home") is None   # cups and other leagues do not count

def test_a_group_is_called_off_its_price_only_when_both_halves_agree():
    row=lambda d,p,won:{"m":{"date":d},"p":p,"p_open":None,"won":won}
    lucky=[row(f"2025-{i:04d}",0.5,1) for i in range(40)]+[row(f"2026-{i:04d}",0.5,i%2) for i in range(40)]
    v=reliability.verdict(lucky,2.0,60)
    assert v["z"]>2 and v["halves"][1]["z"]==0 and v["verdict"]=="as priced"
    strong=[row(f"2025-{i:04d}",0.5,int(i%4!=0)) for i in range(80)]
    assert reliability.verdict(strong,2.0,60)["verdict"]=="more"
    assert reliability.verdict(strong[:10],2.0,60)["verdict"]=="too few"

def test_the_surest_list_leaves_out_a_league_whose_strong_favourites_won_less_than_priced():
    rel={"leagues":{"basketball/womens-college-basketball":{"sure":{"n":525,"priced":0.885,"won":0.851,"verdict":"less"}},
                    "soccer/esp.1":{"sure":{"n":78,"priced":0.79,"won":0.885,"verdict":"as priced"}}}}
    assert weekly.league_record(rel,{"sport":"soccer","competition":"esp.1"})=={"n":78,"priced":0.79,"won":0.885,"verdict":"as priced"}
    assert weekly.league_record(rel,{"sport":"soccer","competition":"ita.1"}) is None
    assert weekly.league_record(None,{"sport":"soccer","competition":"esp.1"}) is None
    t=weekly.tested({"built":"2026-12-07T01:00+00:00","leagues":rel["leagues"],
                     "meetings":{"soccer":{"won_none":{"n":10,"won":0.5,"priced":0.5,"verdict":"as priced"}}},
                     "similar":{"us":{"better":{"n":328,"won":0.537,"priced":0.594,"verdict":"less"}}}})
    assert t["leagues_less"]==["basketball/womens-college-basketball"] and t["meetings"]==10 and t["similar"]==328
    assert t["flagged"]==["American favourites whose record against similar sides beats their price by 10+ points: won 54% of 328, priced 59%"]
