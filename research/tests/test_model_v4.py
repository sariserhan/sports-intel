from datetime import timedelta

import numpy as np
import pytest

import model_v4 as v4
from analyst import tactics
from analyst.v4_features import Form, bayes
import performance
from v4_schedule import due

NOW = v4.instant("2027-01-01T12:00:00Z")


def forecast(lead=75, key="one", league="en.1", teams=("a", "b"), confirmed=False):
    return dict(key=key, kickoff=NOW.isoformat(), issued=(NOW-timedelta(minutes=lead)).isoformat(),
                models={"v4": [.7, .2, .1], "market": [.6, .25, .15]}, confirmed=confirmed,
                league=league, teams=teams, held=[], goals={})


def test_preserve_first_confirmation_and_only_real_windows():
    ledger = {}
    v4.record(ledger, forecast(lead=-1))
    assert not ledger
    v4.record(ledger, forecast())
    assert not due(ledger, NOW-timedelta(minutes=74))
    assert due(ledger, NOW-timedelta(minutes=40))
    v4.record(ledger, forecast(40, confirmed=True))
    v4.record(ledger, forecast(17, confirmed=True))
    item = ledger["one"]
    assert set(item["windows"]) == {"lineups", "60m", "15m"}
    assert item["windows"]["lineups"]["issued"] == forecast(40)["issued"]
    v4.settle(ledger, {"one": dict(kickoff=NOW.isoformat(), result=2)})
    assert item["last"]["miss"] and item["windows"]["60m"]["result"] == 2
    v4.record(ledger, forecast(lead=10))
    assert item["last"]["result"] == 2
    v4.settle(ledger, {"one": dict(kickoff="2027-01-05T12:00Z")})
    assert not ledger


def test_bayesian_venue_and_replacements():
    form = Form()
    form.results.extend([("home", 4, 0, .4), ("away", 0, 3, -.4)])
    form.starts.append(set(range(11)))
    form.minutes.append(("2026-12-30T12:00Z", {1: 90, 2: 60}))
    players = {1: dict(role="keeper", games=8, saves=20, faced=26, value=1),
               11: dict(role="attack", games=10, value=3)}
    x = form.side("home", NOW.isoformat(), list(range(11)), list(range(1, 12)), players)
    assert x["venue_for"] > 1.5 and x["rotation"] == 1 and x["chemistry"] == pytest.approx(90/110)
    assert x["replacement"] == pytest.approx(.15) and x["minutes14"] == pytest.approx(150/11)
    assert x["save_rate"] == pytest.approx(27/36)
    assert sum(bayes(dict(h_venue_for=2, h_venue_against=1, a_venue_for=1, a_venue_against=2))) == pytest.approx(1)


def test_tactics_extracts_only_reported_context():
    s = {"weather": {"temperature": "45", "windSpeed": "NA"},
         "gameInfo": {"officials": [{"position": {"name": "Referee"}, "displayName": "Ref"}]}}
    t = tactics.read(s, {}, {})
    assert t["referee"] == "Ref" and "windSpeed" not in t
    t["observed"] = (NOW + timedelta(minutes=1)).isoformat()
    clubs = [dict(names=["Home"], ground=[0, 0], since="2026-12-29"),
             dict(names=["Away"], ground=[0, 1], since="2025-01-01")]
    m = dict(home="Home", away="Away")
    ctx = v4.context(m, clubs, t, {}, NOW)
    assert ctx["travel"] == pytest.approx(.11119, abs=.0001) and ctx["new_coach"] == 1
    assert "temperature" not in ctx
    t["observed"] = NOW.isoformat()
    assert v4.context(m, clubs, t, {"Ref": [(1, 2)]*20}, NOW)["ref_cards"] == 2


def test_ensemble_learns_from_paired_misses_and_centers_missing_context():
    models = {"catboost": [.8, .1, .1], "v31": [.4, .3, .3]}
    past = [dict(models=models, league="en.1", result=0, confirmed=True,
                 pool=[.4, .3, .3], context={"travel": n/100}) for n in range(120)]
    adj = v4.fit_context(past)
    assert "travel" in adj["params"]
    pool, p, w = v4.combine(models, past, "en.1", True, {}, adj)
    assert pool == p and w["catboost"] > .14 and sum(p) == pytest.approx(1)


def test_slip_rules_skip_overlaps_and_correlated_leagues():
    a, b = forecast(), forecast(key="b", league="it.1", teams=("c", "d"))
    c = forecast(key="c", league="de.1", teams=("a", "f"))
    blocked = dict(b, held=["uncertain result"], league="fr.1")
    assert v4.slip([a, b, c, blocked])["independent_probability"] == pytest.approx(.49)
    past = [dict(r, result=n%2, kickoff=(NOW-timedelta(days=n+1)).isoformat()) for n in range(35) for r in (a, b)]
    assert len(v4.slip([a, b], past)["legs"]) == 1
    assert v4.slip([blocked])["independent_probability"] is None


def test_aggregate_dashboard_never_embeds_game_keys(tmp_path, monkeypatch):
    monkeypatch.setattr(performance, "OUT", tmp_path)
    assert performance.render({}) == {}
    row = dict(forecast(key="PRIVATE_ID"), result=0)
    data = performance.render({"PRIVATE_ID": dict(last=row, windows={"15m": row})})
    assert data["All leagues"]["models"]["V4 ensemble"]["streak"] == "W1"
    assert data["All leagues"]["timings"]["15m"]["n"] == 1
    assert "PRIVATE_ID" not in (tmp_path / "performance.html").read_text()


def test_v4_breaks_equal_starts_by_id_and_keeps_suspensions():
    from analyst.features import Team, predicted
    team = Team()
    team.xis.append(set(range(14)))
    team.banned = {3}
    assert predicted(team, stable=True)[0] == [0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11]


def test_no_result_can_enter_its_own_pre_match_features():
    from analyst.v4_features import dataset
    games = [dict(id=str(i), date=f"2026-01-{1+i*3:02}T12:00Z", hid="home", aid="away",
                  league="eng.1", finish="FT", hs=1, **{"as": 1}) for i in range(7)]
    before, _ = dataset(games, {}, set())
    games[-2]["hs"] = 5
    after, _ = dataset(games, {}, set())
    assert before[0][1] == after[0][1]
    assert before[1][1]["h_form"] != after[1][1]["h_form"]


def test_public_forecast_preserves_issued_history_and_excludes_private_data(tmp_path):
    from v4_public import publish
    import json
    ledger = {}
    row = dict(forecast(), espn="77", pool=[.6,.2,.2], context={"windSpeed": 20},
               weights={"analyst": .1}, playerImpact={"home": [], "away": []},
               lineupChanges={"home": {"in": ["A"], "dropped": ["B"]}, "away": None})
    row["models"].update(model=[.6,.2,.2], lightgbm=[.2,.3,.5], analyst=[.7,.2,.1])
    v4.record(ledger, row)
    v4.record(ledger, dict(row, confirmed=True, issued=(NOW-timedelta(minutes=17)).isoformat()))
    publish(ledger, {}, {"one": row}, NOW, tmp_path, v4.correlated_leagues)
    body = json.loads((tmp_path / "v4-site.json").read_text())
    assert body["version"] == 1
    game = body["games"][0]
    assert game["id"] == "77" and game["source"] == "V4" and game["status"] == "experimental"
    assert game["probabilities"]["LightGBM"] != game["probabilities"]["V4-LightGBM"]
    assert game["agreement"] == dict(matching=2, total=3) and game["confidence"] == .7
    assert [h["confirmed"] for h in game["history"]] == [False, True]
    assert game["history"][1]["checkpoints"] == ["15m", "lineups", "latest"]
    assert game["lineupChanges"]["home"]["in"] == ["A"]
    assert not {"pool", "context", "weights"} & set(game)
