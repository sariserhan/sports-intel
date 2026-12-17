from datetime import datetime, timezone

import numpy as np
import pytest

import model_v3 as v3


def game(key="one", day=3):
    return dict(key=key, league="en.1", kickoff=f"2027-01-{day:02}T15:00:00Z",
                observed="2027-01-01T00:00Z", analyst_at="2027-01-01T00:00Z", books=4,
                market=[.5, .25, .25], model=[.35, .35, .3], analyst=[.6, .2, .2],
                early=[.6, .2, .2], confirmed=False)


def run(state, day, rows=(), results=()):
    now = datetime(2027, 1, day, 12, tzinfo=timezone.utc)
    snapshot = dict(at=now.isoformat(), upcoming=rows, results=results)
    return v3.update(state, snapshot, now)


def settled(g, result=0):
    return dict(key=g["key"], kickoff=g["kickoff"], result=result)


def test_probabilities_and_bounds():
    g = game()
    row = dict(g, opening=g["market"])
    p = v3.forecast(row, v3.PRIOR)
    assert sum(p["v3"]) == pytest.approx(1)
    assert max(p["v3"]) == p["confidence"]
    assert p["disagreement"] == pytest.approx(.25)
    assert np.allclose(v3.forecast(row, {})["v3"], row["market"])
    for bad in ([0, .4, .6], [.2, .3], [.1, .2, .3], [np.nan, .5, .5]):
        with pytest.raises(ValueError):
            v3.probabilities(bad)


def test_learned_adjustments_and_unseen_league():
    g = dict(game(), opening=[.5, .25, .25], result=0, absence=.25, news=1, chances=.2)
    weights = v3.fit([g] * 80)
    assert weights["analyst"] > v3.PRIOR["analyst"]
    assert weights["model"] < v3.PRIOR["model"]
    assert weights["absence"] > 0 and weights["news"] > 0 and weights["chances"] > 0
    assert v3.forecast(g, weights)["v3"][0] > v3.forecast(dict(g, league="new"), weights)["v3"][0]


def test_update_tracks_movement_and_confirmation_then_locks():
    g = game(day=5)
    state = {}
    run(state, 1, [g])
    confirmed = dict(g, market=[.45, .3, .25], confirmed=True, analyst=[.3, .4, .3])
    run(state, 2, [confirmed])
    row = state["games"]["one"]
    assert row["opening"] == g["market"] and row["market"] == confirmed["market"]
    assert np.any(v3.features(row)["lineup"])
    run(state, 3, [g])
    assert state["games"]["one"] == row
    run(state, 6, [confirmed], [settled(g, 2)])
    run(state, 7, [], [settled(g, 1)])
    assert state["games"]["one"]["result"] == 2
    with pytest.raises(ValueError):
        run(state, 2, [g])


def test_no_backfill_and_reject_invalid_sources():
    g = game()
    state = {}
    run(state, 2, [dict(g, books=2), dict(g, analyst_at="2027-01-03T00:00Z"),
                   dict(g, observed="2027-01-03T00:00Z"), dict(g, result=0), dict(g, model=[0, .2, .8])])
    run(state, 4, [g], [settled(g)])
    assert not state["games"]


def test_freeze_then_wait_for_identical_complete_test_set(monkeypatch):
    monkeypatch.setattr(v3, "FIT", 1)
    monkeypatch.setattr(v3, "TEST", 2)
    a, b, c, d = game(), game("b", 6), game("c", 7), game("d", 8)
    state = {}
    run(state, 1, [a, b])
    run(state, 4, [b, c, d], [settled(a)])
    frozen = state["weights"].copy()
    assert state["training_keys"] == ["one"]
    run(state, 9, [], [settled(c), settled(d)])
    assert "test" not in state
    report = run(state, 10, [], [settled(b, 1)])
    assert state["test_keys"] == ["b", "c"]
    assert report["test"]["games"] == 2 and state["weights"] == frozen
    assert sum(x["games"] for x in report["test"]["calibration"]) == 2


def test_void_rescheduled_match_without_backfilling():
    state = {}
    run(state, 1, [game()])
    run(state, 6, [], [settled(game(day=5))])
    assert not state["games"]


def test_monthly_challenger_never_rewrites_old_predictions(monkeypatch):
    import model_v31 as challenger
    monkeypatch.setattr(v3, "FIT", 1)
    monkeypatch.setattr(v3, "TEST", 1)
    state = {}

    def issue(date, upcoming=(), results=()):
        now = v3.instant(date + "T12:00Z")
        v3.update(state, dict(at=now.isoformat(), upcoming=upcoming, results=results), now)
        return challenger.update(state, now)

    a = game()
    b = dict(game("b"), kickoff="2027-02-06T15:00Z")
    issue("2027-01-01", [a])
    first = state["games"]["one"]["v31"].copy()
    issue("2027-01-05", [b], [dict(settled(a), goals={"btts": 1})])
    assert state["monthly"]["trained"] == 0
    assert state["games"]["one"]["goal_results"] == {"btts": 1}
    assert issue("2027-02-01", [b])["trained"] == 1
    assert state["games"]["b"]["v31"]["month"] == "2027-02"
    assert state["games"]["one"]["v31"] == first
    report = issue("2027-02-07", [], [settled(b)])
    assert report["test"]["games"] == 1
    assert "v31" in report["test"] and state["monthly"]["trained"] == 1


def test_goal_markets_learn_independently_and_skip_missing_data():
    import model_v31 as challenger
    g = dict(game(), opening=[.5, .25, .25], goals={"over25": [.55, .45], "btts": [.55, .45]},
             goal_results={"over25": 1, "btts": 0}, result=0)
    assert challenger.fit_goals([g] * 99, "over25") is None
    model = challenger.train([g] * 100, "2027-02")
    row = v3.forecast(g, v3.PRIOR)
    challenger.predict(row, model)
    assert row["v31"]["goals"]["over25"] > .5 > row["v31"]["goals"]["btts"]
    report = challenger.compare([row])
    assert report["btts"]["brier"]["v31"] < .25
    assert report["over25"]["games"] == 1


def test_league_threshold_and_calibration_use_previous_issued_forecasts():
    import model_v31 as challenger
    row = v3.forecast(dict(game(), opening=[.5, .25, .25], result=2), v3.PRIOR)
    challenger.predict(row, challenger.train([], "2027-01"))
    rows = [row] * 300
    assert "home/en.1" not in v3.fit(rows, eligible_leagues=set())
    model = challenger.train(rows, "2027-02")
    assert "home/en.1" in model["weights"] and "home" not in model["weights"]
    assert .75 <= model["scale"] < 1
    challenger.predict(row, model)
    assert row["v31"]["confidence"] < max(row["v31"]["raw"])


def test_shadow_filter_requires_repeated_underperformance_across_weeks():
    import model_v31 as challenger
    from datetime import timedelta
    row = v3.forecast(dict(game(), opening=[.5, .25, .25], result=2, news=1), v3.PRIOR)
    model = challenger.train([], "2027-01")
    challenger.predict(row, model)
    assert row["v31"]["slip_side"] == 0
    row["v31"]["p"] = [.8, .1, .1]
    assert not challenger.errors([row] * 100)["availability"]["block"]
    rows = [dict(row, kickoff=(v3.instant(row["kickoff"]) + timedelta(days=i)).isoformat()) for i in range(100)]
    model["errors"] = challenger.errors(rows)
    challenger.predict(row, model)
    assert "availability" in row["v31"]["held_back"]
    assert row["v31"]["slip_side"] is None
