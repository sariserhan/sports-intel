from datetime import timedelta

import numpy as np
import pytest
from analyst.tactics import read
from v5.features import at
from v5.forward import settle
from v6 import forward as live
from v6.engine import PRIOR, combine, enrich, forecast, learn, temperature
from v6.replay import draw_risk
from v6.window import due

NOW = at("2026-12-20T13:00Z")
P = [0.52, 0.26, 0.22]
KICK = (NOW + timedelta(minutes=40)).isoformat()
G = dict(
    espn="1",
    key="one",
    issued=NOW.isoformat(),
    observed=NOW.isoformat(),
    analyst_at=NOW.isoformat(),
    kickoff=KICK,
    books=4,
    confirmed=False,
    market=P,
    opening=[0.5, 0.3, 0.2],
)
M = dict(id="1", state="pre", date=KICK, league="eng.1", hid="a", aid="b")


def test_forecast_time_identity_and_freshness():
    assert live.eligible(G, M, NOW)
    for m in (dict(M, id="2"), dict(M, state="in"), dict(M, date=NOW.isoformat()), dict(M, hs=0)):
        assert not live.eligible(G, m, NOW)
    for g in (dict(G, books=2), dict(G, result=1), dict(G, observed=KICK), dict(G, analyst_at=KICK)):
        assert not live.eligible(g, M, NOW)
    assert not live.eligible(G, M, at(KICK))
    assert due({"one": {"last": G}}, NOW)
    assert not due({"one": {"last": dict(G, confirmed=True)}}, NOW)
    assert not due({"one": {"last": G}}, at(KICK))


def test_early_weights_only_use_their_labels():
    rows = [(M, dict(absolute_gap=55, expected_total=2.2), 0)] * 25
    scores = {k: np.tile(P if k == "goals" else P[::-1], (25, 1)) for k in PRIOR}
    params = learn(rows, scores)
    pred = combine(rows, scores, params)
    assert np.allclose(pred.sum(1), 1) and pred[0, 0] > pred[0, 2]
    assert np.allclose(pred, combine([(m, f, 2) for m, f, _ in rows], scores, params))
    assert 0.75 <= temperature(pred, np.zeros(len(pred), int)) <= 1.25
    with pytest.raises(ValueError):
        forecast(rows, rows)


def test_known_and_unknown_shot_quality_stay_distinct():
    x = enrich(dict(h_proxy_xg=2, a_proxy_xga=1, h_press=3, a_poss=40))
    assert x["h_proxy_xg_match"] == 1.5 and x["h_press_possession"] == 120
    assert "h_observed_xg_match" not in x
    teams = [
        dict(
            team=dict(id=t),
            statistics=[
                dict(name="totalShots", displayValue="4"),
                dict(name="expectedGoals", displayValue="0.65"),
            ],
        )
        for t in ("a", "b")
    ]
    assert read(dict(boxscore=dict(teams=teams)), M, {})["st"]["home"]["expectedGoals"] == 0.65


def test_lineup_validation_and_changed_kickoff(monkeypatch):
    xi = {k: [[str(i), "G", i] for i in range(11)] for k in ("home", "away")}
    lineup = dict(xi=xi, c=1, observed=NOW.isoformat())
    assert live.valid_xi(lineup, NOW)
    assert not live.valid_xi(dict(lineup, observed=KICK), NOW)
    monkeypatch.setattr(live, "utcnow", lambda: NOW)
    c = {"date": KICK, "status": {"type": {"state": "pre"}}}
    monkeypatch.setattr(live.tactics, "get", lambda *a, **kw: dict(header=dict(id="1", competitions=[c])))
    monkeypatch.setattr(live.tactics, "read", lambda *a: lineup)
    assert live.refresh(M)
    c["date"] = NOW.isoformat()
    assert live.refresh(M) is None
    xi["away"][0] = xi["away"][1]
    assert not live.valid_xi(lineup, NOW)


def test_checkpoint_preserves_matched_forecast_until_exact_settlement():
    ledger = {}
    row = dict(
        id="1", kickoff=KICK, issued=NOW.isoformat(), late=False, confirmed=False, models={"V4": P, "V6": P}
    )
    assert live.record(ledger, "one", row)
    new = dict(
        row,
        issued=(NOW + timedelta(minutes=10)).isoformat(),
        late=True,
        confirmed=True,
        models={"V6": P[::-1]},
    )
    assert live.record(ledger, "one", new)
    assert not live.record(ledger, "one", dict(row, issued=KICK))
    assert not live.record(ledger, "one", dict(row, issued=(NOW + timedelta(minutes=20)).isoformat()))
    settle(ledger, {"one": dict(G, espn="2", result=0, settled=KICK)}, at(KICK))
    assert "result" not in ledger["one"]
    settle(ledger, {"one": dict(G, result=0, settled=KICK)}, at(KICK))
    report = live.report(list(ledger.values()))
    assert report["matched"]["V6"]["accuracy"] == 1
    assert report["lineup"]["V6"]["accuracy"] == 0
    assert report["latest"]["V6"]["interval"] is None
    assert "highConfidence" not in report["matched"]


def test_zero_draw_warnings_do_not_mean_zero_precision():
    assert draw_risk([P], [0])["precision"] is None
    assert draw_risk([[0.4, 0.31, 0.29], P], [1, 1])["recall"] == 0.5


def test_live_market_and_player_signals():
    g = dict(G, playerImpact={"home": [dict(missing=True, impact=3)], "away": []})
    fields = live.live_fields(
        g, dict(h_rest=4, a_rest=2, h_load14=3, a_load14=1), dict(windSpeed=13, ref_cards=5)
    )
    assert fields["movement_size"] == pytest.approx(0.04)
    assert fields["key_gap"] == -3 and fields["windSpeed"] == 13 and fields["load_gap"] == 2
    assert "temperature" not in fields
    models = {"core": P, "Market": P[::-1]}
    assert live.live_pool(models, "a", False, []).sum() == pytest.approx(1)


def test_end_to_end_shadow_run_with_separate_lineup_and_settlement(monkeypatch, tmp_path):
    from v5.features import save, read

    root = tmp_path / "v6"
    monkeypatch.setattr(live, "OUT", tmp_path / "v5")
    monkeypatch.setattr(live, "ROOT", root)
    monkeypatch.setattr(live, "utcnow", lambda: NOW)
    monkeypatch.setattr(live, "archive", lambda: ([M], {}))

    class State:
        def features(self, m, t):
            return dict(h_rest=3, a_rest=5, h_load14=2, a_load14=1)

    monkeypatch.setattr(live, "build", lambda *a, **kw: ([], State(), {"fingerprint": "test"}))
    monkeypatch.setattr(
        live,
        "forecast",
        lambda *a: {k: np.array([P]) for k in ("V6", "V5core", "temperature", "matchup", "draw")},
    )
    with_league = dict(G, league="en.1")
    save(tmp_path / "v3-shadow.json", dict(games=dict(one=with_league)))
    save(tmp_path / "v4-ledger.json", dict(one=dict(last=dict(G, models=dict(v4=P)))))
    live.run()
    entry = read(root / "ledger.gz")["one"]
    assert entry["matched"]["models"]["V4"] == P
    assert not entry["confirmed"]
    monkeypatch.setattr(live, "utcnow", lambda: NOW + timedelta(minutes=10))
    xi = {s: [[s + str(i), "G", i] for i in range(11)] for s in ("home", "away")}
    monkeypatch.setattr(live, "refresh", lambda m: dict(c=1, observed=NOW.isoformat(), xi=xi))
    live.run(late=True)
    assert read(root / "ledger.gz")["one"]["confirmed"]
    monkeypatch.setattr(live, "utcnow", lambda: NOW + timedelta(hours=5))
    save(
        tmp_path / "v3-shadow.json",
        dict(games=dict(one=dict(with_league, result=0, settled=live.utcnow().isoformat()))),
    )
    live.run()
    stats = read(root / "metrics.json")
    assert stats["matched"]["V6"]["n"] == 1 and stats["lineup"]["V6"]["n"] == 1
    assert stats["coverage"]["settled"] == 1


def test_review_waits_for_earlier_results_and_uses_only_matched_snapshots(monkeypatch):
    from v6 import milestone

    monkeypatch.setattr(milestone, "TARGET", 2)

    def fixture(i):
        return dict(
            id=str(i),
            kickoff=(NOW + timedelta(hours=i)).isoformat(),
            result=0,
            settled=(NOW + timedelta(hours=i + 3)).isoformat(),
            models={"V6": P[::-1]},
            matched=dict(issued=NOW.isoformat(), confirmed=False, models={k: P for k in milestone.MODELS}),
        )

    rows = {i: fixture(i) for i in (3, 2, 1)}
    rows[4] = fixture(2)
    rows[1].pop("result")
    now = NOW + timedelta(days=3)
    status = milestone.review(rows, now)
    assert status["overdue"] == 1 and status["duplicates"] == 1 and not status["ready"]
    rows[1]["result"] = 0
    rows[3]["result"] = 1
    final = milestone.review(rows, now)
    assert final["ready"] and final["models"]["V6"]["accuracy"] == 1
    assert final["models"]["V4"]["n"] == 2
    rows[1]["matched"]["issued"] = rows[1]["kickoff"]
    with pytest.raises(ValueError):
        milestone.review(rows, now)


def test_release_only_current_pregame_probabilities():
    from v6.publish import release

    entry = dict(
        id="1",
        league="en.1",
        kickoff=KICK,
        sourceIssued=NOW.isoformat(),
        issued=NOW.isoformat(),
        models=dict(V4=P, V5core=P, V6=P, private="hidden"),
        late=False,
    )
    peer = dict(one=dict(last=dict(G, league="en.1", models=dict(v4=P))))
    assert set(release({"one": entry}, peer, NOW)[0]) == {
        "id",
        "key",
        "league",
        "kickoff",
        "v4Issued",
        "issued",
        "V5",
        "V6",
    }
    assert not release({"one": entry}, peer, at(KICK))
    for bad in [dict(late=True), dict(id="55"), dict(result=1), dict(models={})]:
        assert not release({"one": dict(entry, **bad)}, peer, NOW)
