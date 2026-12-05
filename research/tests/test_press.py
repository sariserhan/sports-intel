import datetime as dt,os,sys
sys.path.insert(0,os.path.join(os.path.dirname(__file__),".."))
import press

NOW=dt.datetime(2026,12,5,6,0,tzinfo=dt.timezone.utc)
RSS=b"""<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[Juve, arriva un nuovo infortunio: Cabal dovr&agrave; operarsi]]></title><link>https://cds.it/1</link><pubDate>Fri, 04 Dec 2026 17:46:00 +0100</pubDate><description>&lt;p&gt;Spalletti&lt;/p&gt;</description></item>
<item><title>No link here</title></item>
</channel></rss>"""
ATOM=b"""<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Kartal yuhalandi</title><link href="https://x.com.tr/2"/><updated>2026-12-04T10:00:00Z</updated></entry></feed>"""

def test_feeds_parse_rss_and_atom_with_entities_and_times():
    [a]=press.parse_feed(RSS)
    assert a["t"]=="Juve, arriva un nuovo infortunio: Cabal dovrà operarsi" and a["u"]=="https://cds.it/1"
    assert a["at"]=="2026-12-04T16:46Z" and a["d"]=="Spalletti"
    [b]=press.parse_feed(ATOM)
    assert b["u"]=="https://x.com.tr/2" and b["at"]=="2026-12-04T10:00Z"
    assert press.parse_feed(b"<not xml")==[]

def test_names_fold_to_what_papers_print():
    assert press.fold("Beşiktaş Kartalı Köln")=="besiktas kartali koln"
    assert "roma" in press.aliases("AS Roma") and "juve" in press.aliases("Juventus")
    assert "fortuna" in press.aliases("Fortuna Sittard") or "fortuna sittard" in press.aliases("Fortuna Sittard")
    assert "manchester" not in press.aliases("Manchester United")

def test_topics_are_tagged_in_each_language():
    assert press.tags("Juve, nuovo infortunio per Spalletti")==["injury"]
    assert press.tags("Roma, trasferta vietata ai tifosi a Bologna")==["fans"]
    assert press.tags("Juventus fischiata dai tifosi allo Stadium")==["fans"]
    assert press.tags("Fenerbahçe taraftarı yönetimi protesto etti")==["fans"]
    assert press.tags("Trainer entlassen: Krise in Bremen")==["coach","crisis"]
    assert press.tags("Genoa in casa con maglia da trasferta")==[]
    assert press.tags("Bookmakers like Arsenal")==[]

def game(id,home,away,comp="ita.1",kickoff="2026-12-06T17:00Z"):
    return {"id":id,"home":home,"away":away,"competition":comp,"kickoff":kickoff}

def log_of(*rows):
    return {u:{"t":t,"u":u,"p":"ANSA","lang":"it","src":src,"at":at,"seen":at,"d":d} for (t,u,src,at,*rest) in rows for d in [rest[0] if rest else ""]}

def test_headlines_match_the_named_team_only_from_its_country_and_before_now():
    log=log_of(("Juve, nuovo infortunio","https://a/1","ita","2026-12-04T17:00Z"),
               ("Juve Stabia, ko in casa","https://a/2","ita","2026-12-04T18:00Z"),
               ("Juventus target, says Marca","https://a/3","esp","2026-12-04T18:00Z"),
               ("Juve, tifosi in contestazione","https://a/4","ita","2026-12-05T07:00Z"),
               ("Juve, vecchia storia","https://a/5","ita","2026-11-20T07:00Z"),
               ("Calcio femminile: Juve batte la Roma","https://a/6","ita","2026-12-04T19:00Z"),
               ("Il derby di Torino","https://a/7","ita","2026-12-04T19:00Z","Juve e Toro si preparano"))
    out=press.match([game("g1","Juventus","Udinese"),game("g2","Juve Stabia","Bari","ita.2")],log,NOW)
    assert [x["u"] for x in out["g1"]["home"]]==["https://a/1"]
    assert out["g1"]["home"][0]["tags"]==["injury"]
    assert [x["u"] for x in out["g2"]["home"]]==["https://a/2"]

def test_uefa_reads_every_country_and_started_games_are_skipped():
    log=log_of(("Galatasaray'a kötü haber","https://t/1","tur","2026-12-04T10:00Z"))
    out=press.match([game("g1","Galatasaray","Juventus","uefa.champions","2026-12-08T20:00Z"),game("g2","Galatasaray","Konyaspor","tur.1","2026-12-05T05:00Z")],log,NOW)
    assert list(out)==["g1"] and out["g1"]["home"][0]["u"]=="https://t/1"

def test_the_log_keeps_first_sightings_and_forgets_old_ones():
    src=("ita","ANSA","it","https://ansa/rss","rss")
    log={"https://old":{"t":"x","u":"https://old","p":"ANSA","lang":"it","src":"ita","at":"2026-11-20T00:00Z","seen":"2026-11-20T00:00Z","d":""}}
    new=press.update(log,[(src,[{"t":"Juve","u":"https://n/1","at":None,"d":""}]),(("ita","x","it","u","rss"),None)],NOW)
    assert new==1 and "https://old" not in log and log["https://n/1"]["at"]=="2026-12-05T06:00Z"
    assert press.update(log,[(src,[{"t":"Juve changed","u":"https://n/1","at":"2026-12-05T07:00Z","d":""}])],NOW)==0
    assert log["https://n/1"]["t"]=="Juve"

def test_sources_follow_the_competitions():
    keys={s[0] for s in press.sources({"ita.1","nba"})}
    assert keys=={"ita","espn:nba"}
    assert {s[0] for s in press.sources({"uefa.europa"})}==set(press.FEEDS)

def test_fan_unrest_coach_and_crisis_hold_the_side_they_name_in_football_only():
    log=log_of(("Juventus fischiata dai tifosi allo Stadium","https://a/1","ita","2026-12-04T17:00Z"),
               ("Udinese, nuovo infortunio per Davis","https://a/2","ita","2026-12-04T17:00Z"),
               ("Fans will start to trust me when Man Utd win","https://b/1","eng","2026-12-04T17:00Z"),
               ("Celtics coach under pressure after loss","https://c/1","espn:nba","2026-12-04T17:00Z"))
    games=[game("g1","Juventus","Udinese")|{"sport":"soccer"},game("g2","Manchester United","Leeds United","eng.1")|{"sport":"soccer"},
           game("g3","Boston Celtics","Miami Heat","nba")|{"sport":"basketball"}]
    h=press.holds(games,log,NOW)
    assert h=={"g1":{"home":"local press, fan unrest: Juventus fischiata dai tifosi allo Stadium (ANSA)"}}

def test_weekly_adds_the_press_holds_to_the_side():
    import weekly
    g={"id":"g1","sport":"soccer","competition":"ita.1","kickoff":"2026-12-06T17:00Z","home":"AS Roma","away":"Bologna","hold":{"home":["backed side cold"],"away":[],"total":[]}}
    log=log_of(("Roma, trasferta vietata ai tifosi a Bologna","https://a/1","ita","2026-12-04T17:00Z"))
    assert weekly.press_holds([g],log,NOW)==1
    assert g["hold"]["home"][1].startswith("local press, fan unrest: Roma, trasferta vietata") and g["hold"]["away"]==[]

def test_a_lifted_ban_holds_no_one_and_short_names_need_capitals():
    log=log_of(("Fenerbahçe ile Trabzonspor arasındaki deplasman yasağı kaldırıldı!","https://t/1","tur","2026-12-04T10:00Z"),
               ("Het is crisis: om te huilen bij Club Brugge","https://b/1","bel","2026-12-04T10:00Z"),
               ("OM : la crise s'installe","https://f/1","fra","2026-12-04T10:00Z"))
    games=[game("g1","Fenerbahce","Konyaspor","tur.1")|{"sport":"soccer"},game("g2","Marseille","Club Brugge","uefa.europa","2026-12-10T20:00Z")|{"sport":"soccer"}]
    h=press.holds(games,log,NOW)
    assert "g1" not in h
    assert h["g2"]=={"home":"local press, crisis: OM : la crise s'installe (ANSA)","away":"local press, crisis: Het is crisis: om te huilen bij Club Brugge (ANSA)"}
