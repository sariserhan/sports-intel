"""The NFL challenger must only know what was available before the game."""

import datetime as dt
import sys
from copy import deepcopy
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "multi"))
import nfl_context as model
import nfl_data as data
import nfl_evaluate as evaluate
import nfl_shadow as shadow
import nfl_units as units
import us_analyst


def play(typ="Pass Reception", text="QB pass short right to WR", yards=5, down=1, **extra):
    return {
        "id": "123",
        "type": {"text": typ},
        "text": text,
        "statYardage": yards,
        "start": {"team": {"id": "A"}, "down": down, "distance": 10, "yardsToEndzone": 20},
        **extra,
    }


@pytest.mark.parametrize("down,minimum", [(1, 5), (2, 7), (3, 10), (4, 10)])
def test_success_uses_distance_and_down(down, minimum):
    assert data.pass_outcome(play(down=down, yards=minimum)) == ("A", down, 2, 1, "short", 1)
    assert data.pass_outcome(play(down=down, yards=minimum - 1))[-1] == 0


def test_throw_depth_is_not_inferred_from_final_yards_or_turnovers():
    assert data.pass_outcome(play(yards=65))[-2:] == ("short", 1)
    assert data.pass_outcome(play("Pass Incompletion", "pass incomplete deep left"))[-2:] == ("deep", 0)
    assert data.pass_outcome(play("Pass Interception Return", "pass short", 70))[-1] == 0
    assert data.pass_outcome(play("Passing Touchdown", "40 Yd pass from QB"))[-2:] == ("unknown", 1)
    assert data.pass_outcome(play("Sack", "sacked", -3))[-2:] == ("unknown", 0)
    assert data.pass_outcome(play("Fumble Recovery (Opponent)", yards=40))[-1] == 0
    assert data.pass_outcome(play("Rush")) is None
    assert data.pass_outcome(play(isPenalty=True)) is None
    assert data.pass_outcome(play(text="pass deep. PENALTY. No Play")) is None
    assert data.pass_outcome(play(text="QB spiked the ball", typ="Pass Incompletion", yards=0)) is None
    assert data.pass_outcome(play(start={})) is None


def game(i, season=2026, final=True):
    when = dt.date(season, 9, 1) + dt.timedelta(days=i * 7)
    return {
        "id": f"{season}-{i}",
        "league": "nfl",
        "sport": "football",
        "stage": "regular-season",
        "date": f"{when}T17:00Z",
        "season": season,
        "hid": "A",
        "aid": "B",
        "home": "A",
        "away": "B",
        "done": final,
        "state": "post" if final else "pre",
        "hs": (24 if i % 2 else 14) if final else None,
        "as": 17 if final else None,
    }


def result():
    return {
        "teams": ["A", "B"],
        "units": {
            t: {"attempts": 24, "sacks_allowed": 2, "hits_made": 5, "passers": {t: 24}} for t in ("A", "B")
        },
        "odds": {"H": 1.5, "A": 2.8},
        "plays": [["A", 1, 2, 0, "short", 1, 20], ["B", 3, 1, 1, "deep", 0, 10]],
    }


def test_aggregation_deduplicates_plays_and_skips_other_teams():
    s = {
        "drives": {
            "previous": [
                {"plays": [play(), play(), play(id="x", isPenalty=True)]},
                {"plays": [play(id="y", start={**play()["start"], "team": {"id": "C"}})]},
            ]
        }
    }
    assert data.aggregate(game(0), s) == [["A", 1, 2, 1, "short", 1, 1]]


def test_situations_partial_pool_and_unknown_does_not_get_a_depth_bonus():
    league = model.Passing()
    for band, hits in (("short", 12), ("deep", 3), ("unknown", 0)):
        league.add((1, 2, 0, band), 20, hits)
    rates = model.references(league)
    short, deep, unknown = [rates[(1, 2, 0, band)] for band in ("short", "deep", "unknown")]
    assert short[2] > short[1] > deep[2]
    assert (short[2] + deep[2]) / 2 == pytest.approx(unknown[2])
    assert unknown[2] == unknown[1] == 0.25


def test_own_score_box_score_prices_and_later_games_cannot_move_forecast():
    games = [game(i) for i in range(6)]
    results = {g["id"]: result() for g in games}
    before = model.rows(games, results)
    assert len(before) == 3
    first = before[0][1]
    assert first["detail"]["home"]["offense"]["plays"] == 60
    assert first["detail"]["away"]["allowed"]["plays"] == 60
    assert first["passing"]["home"]["context"] > first["passing"]["away"]["context"]
    for g in games[3:]:
        g["hs"] = 0
        results[g["id"]]["plays"][0][-2] = 0
        results[g["id"]]["odds"] = None
        results[g["id"]]["units"]["B"].update(hits_made=20, sacks_allowed=10, passers={"new": 24})
    after = model.rows(games[::-1], results)
    assert after[0][1] == first
    assert after[1][1] != before[1][1]
    assert model.rows(games[:3] + [game(3, final=False)], results)[0][1] == first


def test_new_season_resets_pass_usage_and_bad_joins_fail():
    games = [game(i, season) for season in (2025, 2026) for i in range(4)]
    results = {g["id"]: result() for g in games}
    assert model.rows(games, results)[-1][1]["detail"]["home"]["offense"]["games"] == 3
    with pytest.raises(ValueError, match="Duplicate"):
        model.rows(games + games, results)
    results[games[0]["id"]]["teams"].reverse()
    with pytest.raises(ValueError, match="Team IDs"):
        model.rows(games, results)
    games[1]["date"] = games[0]["date"]
    with pytest.raises(ValueError, match="delay"):
        model.rows(games, results)


def test_monthly_training_gap_and_elo_parity(monkeypatch):
    games = [game(i) for i in range(9)]
    games[4]["date"] = "2026-09-27T01:00Z"
    games[5]["date"] = "2026-09-30T01:00Z"
    results = {g["id"]: result() for g in games}
    rs = model.rows(games, results)
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    preds = model.replay(rs, "2026-10")
    assert len(preds) == 3
    assert preds[0]["training_games"] == 2
    old = us_analyst.rows(games, {})
    assert preds[0]["elo"] == pytest.approx(us_analyst.fit_predict(old[:2], old[3:4], ["elo"])[0])


def test_agreement_cannot_select_retrospective_player_features():
    rs = [(game(1), {}, 1)]
    preds = {k: {"2026-1": 0.99 if k == "players" else 0.6} for k in us_analyst.SETS}
    out = us_analyst.score(rs, preds, {"2026-1": result()["odds"]})
    assert out["agreement"]["set"] == "elo"


def test_prices_match_on_identical_games_and_uncertainty_keeps_weeks_together():
    base = {
        "elo": 0.6,
        "context": 0.6,
        "raw": 0.6,
        "situation": 0.6,
        "season": 2026,
        "won": 1,
        "passing": {
            side: dict.fromkeys(["raw", "situation", "context", "offense", "league"], 0.5)
            for side in ("home", "away")
        },
        "actual_passing": {"home": 0.4, "away": 0.6},
    }
    group = [dict(base, kickoff=game(i)["date"], market=0.7 if i else None) for i in range(2)]
    report = evaluate.report(group + [dict(base, won=0.5)])
    assert report["priced"]["n"] == 1 and report["all"]["n"] == 2
    assert report["passing"]["team_games"] == 4
    assert report["passing"]["mae"]["context"] == 0.1
    assert report["all"]["context_log_loss_gain_over"]["elo"]["ci95"] == [0, 0]
    assert evaluate.weekly_interval([group[0]] * 2, [1, -1]) is None


def test_ledger_cannot_backfill_or_replace_prices_and_reschedules_are_separate():
    g = game(3, final=False)
    kickoff = dt.datetime.fromisoformat(g["date"])
    now = kickoff - dt.timedelta(days=2)
    r = dict(g, kickoff=g["date"], won=None)
    ledger = {}
    shadow.issue(ledger, [(g, r)], now, lambda _: 0.6, lambda: now)
    saved = deepcopy(ledger)
    shadow.issue(ledger, [(g, r)], now, lambda _: 0.9, lambda: now)
    assert ledger == saved and len(ledger) == 1
    assert not shadow.scheduled(g, kickoff - dt.timedelta(hours=1))
    times = iter((now, kickoff))
    missed = {}
    shadow.issue(missed, [(g, r)], now, lambda _: 0.9, lambda: next(times))
    assert not missed
    history = {g["id"]: result()}
    end = kickoff + dt.timedelta(days=1)
    assert shadow.settle(ledger, [dict(game(3), aid="X")], history, end)[0] == {"unmatched": 1}
    assert shadow.settle(ledger, [dict(game(3), hs=17)], history, end)[0] == {"tied": 1}
    counts, rows = shadow.settle(ledger, [game(3)], history, end)
    assert counts == {"settled": 1} and rows[0]["market"] == 0.6 and rows[0]["won"] == 1
    assert ledger == saved


def test_earlier_utc_day_in_other_fixture_has_not_yet_entered_league_average():
    games = [game(i) for i in range(4)]
    other = dict(game(0), id="other", hid="C", aid="D", date="2026-09-21T01:00Z")
    data_by_id = {g["id"]: result() for g in games}
    league = model.rows(games, data_by_id)[0][1]["passing"]["home"]["league"]
    # One day before kickoff, even missing pass data for that game should not be read.
    earlier = model.rows(games + [other], data_by_id)[0][1]["passing"]["home"]["league"]
    assert earlier == league
    other["date"] = "2026-09-20T01:00Z"
    data_by_id["other"] = {
        "teams": ["C", "D"],
        "plays": [["C", 1, 2, 0, "deep", 0, 20], ["D", 1, 2, 0, "short", 0, 20]],
    }
    assert model.rows(games + [other], data_by_id)[0][1]["passing"]["home"]["league"] < league


def test_benchmark_requires_verified_sides_time_and_pregame_state(monkeypatch):
    g = game(3, final=False)
    event = {
        "date": g["date"],
        "status": {"type": {"state": "pre"}},
        "competitors": [
            {"homeAway": side, "team": {"id": team}} for side, team in (("home", "A"), ("away", "B"))
        ],
    }
    summary = {
        "header": {"id": g["id"], "competitions": [event]},
        "pickcenter": [{"homeTeamOdds": {"moneyLine": -120}, "awayTeamOdds": {"moneyLine": 105}}],
    }
    monkeypatch.setattr(shadow.us_games, "summary", lambda _: summary)
    assert 0.5 < shadow.benchmark(g) < 0.6
    assert shadow.benchmark(dict(g, date=game(4)["date"])) is None
    assert shadow.benchmark(dict(g, hid="B", aid="A")) is None
    event["status"]["type"]["state"] = "post"
    assert shadow.benchmark(g) is None


def test_future_score_and_stale_snapshot_fail():
    g = game(3, final=False)
    r = dict(g, kickoff=g["date"])
    now = dt.datetime.fromisoformat(g["date"]) - dt.timedelta(days=2)
    with pytest.raises(ValueError, match="future NFL game"):
        list(shadow.upcoming([game(3)], {}, now))
    ledger = {}
    with pytest.raises(ValueError, match="Stale"):
        shadow.issue(ledger, [(g, r)], now - dt.timedelta(hours=2), lambda _: None, lambda: now)
    assert not ledger


def test_offline_refresh_matches_replay_and_forward_settles(tmp_path, monkeypatch):
    games = [game(i, 2025) for i in range(10)] + [game(i) for i in range(3)]
    games.append(game(3, final=False))
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    monkeypatch.setattr(data, "schedule", lambda _: games)
    monkeypatch.setattr(data, "fetch_result", lambda g: result())
    data.refresh(tmp_path)
    slate, results, _ = evaluate.load(tmp_path)
    now = dt.datetime.fromisoformat(games[-1]["date"]) - dt.timedelta(days=3)
    ledger = {}
    shadow.issue(ledger, shadow.upcoming(slate, results, now), now, lambda _: None, lambda: now)
    assert len(ledger) == 1
    games[-1] = game(3)
    data.refresh(tmp_path)
    finished, results, _ = evaluate.load(tmp_path)
    _, settlements = shadow.settle(ledger, finished, results, now + dt.timedelta(days=4))
    backtest, _ = evaluate.evaluate(finished, results)
    assert settlements[0]["context"] == pytest.approx(backtest[-1]["context"])
    assert settlements[0]["passing"] == backtest[-1]["passing"]
    assert evaluate.report(settlements)["priced"] == {"n": 0}


def test_boxscore_uses_labeled_totals_and_ignores_injury_blurbs():
    def team(k):
        return {
            "team": {"id": k},
            "statistics": [
                {
                    "name": "passing",
                    "labels": ["SACKS", "C/ATT"],
                    "totals": ["3-19", "18/25"],
                    "athletes": [
                        {"athlete": {"id": "11"}, "stats": ["3-19", "16/20"]},
                        {"athlete": {"id": "12"}, "stats": ["0-0", "2/5"]},
                    ],
                },
                {"name": "defensive", "labels": ["SACKS", "QB HTS"], "totals": ["2", "7"]},
            ],
        }

    raw = {"boxscore": {"players": [team("A"), team("B")]}, "injuries": [{"status": "Out"}]}
    actual = units.boxscore(game(0), raw)
    assert actual["A"] == {"attempts": 25, "hits_made": 7, "sacks_allowed": 3, "passers": {"11": 20, "12": 5}}
    raw["boxscore"]["players"][0]["statistics"][0]["athletes"].pop()
    raw["boxscore"]["players"][0]["statistics"][1]["totals"][1] = "--"
    parsed = units.boxscore(game(0), raw)
    assert parsed["A"]["passers"] is None and parsed["A"]["hits_made"] is None
    raw["boxscore"]["players"][1]["team"]["id"] = "bad"
    with pytest.raises(ValueError, match="Mismatched"):
        units.boxscore(game(0), raw)


def test_pass_rush_rates_use_opposing_dropbacks_and_sacks_are_not_added_to_hits():
    history = units.UnitHistory()
    for i in range(3):
        history.record(
            game(i),
            {
                "A": {"passers": {"1": 18}, "attempts": 18, "sacks_allowed": 2, "hits_made": 1},
                "B": {"passers": {"2": 40}, "attempts": 40, "sacks_allowed": 0, "hits_made": 6},
            },
        )
    h = history.team("A")
    a = history.team("B")
    assert h["allowed_plays"] == a["made_plays"] == 60
    assert a["allowed_plays"] == h["made_plays"] == 120
    assert h["sacks_allowed"] == pytest.approx((6 + 100 * (6 / 180)) / 160)
    assert h["hits_allowed"] == pytest.approx((18 + 100 * (21 / 180)) / 160)
    assert a["hits_made"] == h["hits_allowed"]
    assert history.matchup("A", "B")["hits_made"] < 0
    assert history.matchup("A", "B")["hits_allowed"] > 0


def test_recent_passer_not_selected_by_name_or_current_game():
    history = units.UnitHistory()
    for i, leader in enumerate(["former", "first", "first", "second", "second"]):
        u = result()["units"]
        u["A"]["passers"] = {leader: 24}
        history.record(game(i), u)
        if i == 3:
            a = history.team("A")
            assert a["passer_id"] == "first" and a["recent_share"] == 0 and a["window_share"] == 0.5
    assert history.team("A") is None
    assert history.matchup("A", "B") == {}


def feed(now, status="Out"):
    return {
        "timestamp": now.isoformat(),
        "season": {"year": 2026},
        "injuries": [
            {
                "id": "A",
                "injuries": [
                    {
                        "status": status,
                        "date": (now - dt.timedelta(hours=1)).isoformat(),
                        "athlete": {
                            "team": {"id": "A"},
                            "position": {"abbreviation": "QB"},
                            "links": [{"href": "https://www.espn.com/nfl/player/_/id/22/abc"}],
                        },
                    }
                ],
            }
        ],
    }


def test_qb_status_requires_matching_id_team_date_and_next_fixture():
    g = game(3, final=False)
    now = dt.datetime.fromisoformat(g["date"]) - dt.timedelta(days=2)
    detail = {
        side: {"passer_id": "22", "last_game": game(2)["date"], "lead_share": 0.9}
        for side in ("home", "away")
    }

    def status(source, fixtures=None):
        return units.availability(source, g, detail, now, units.next_games(fixtures or [g], now))

    assert status(None) is None
    assert status(feed(now - dt.timedelta(hours=10))) is None
    assert status(feed(now + dt.timedelta(minutes=1))) is None
    assert status(dict(feed(now), season={"year": 2025})) is None
    assert status(feed(now))["away"] is None
    assert units.projected_share(detail["home"], status(feed(now))["home"]) == 0
    for label in ("Active", "Doubtful", "Questionable"):
        assert units.projected_share(detail["home"], status(feed(now, label))["home"]) == 0.9
    for edit in ({"team": {"id": "B"}}, {"id": "other"}, {"position": {"abbreviation": "TE"}}):
        source = feed(now)
        source["injuries"][0]["injuries"][0]["athlete"].update(edit)
        assert status(source)["home"] is None
    prior = dict(g, id="prior", date=(now + dt.timedelta(hours=2)).isoformat())
    assert status(feed(now), [g, prior])["home"] is None
    source = feed(now)
    reports = source["injuries"][0]["injuries"]
    reports.append(dict(reports[0], status="Active"))
    assert status(source)["home"] is None
    for at in (now + dt.timedelta(minutes=1), now - dt.timedelta(days=7)):
        source = feed(now)
        source["injuries"][0]["injuries"][0]["date"] = at.isoformat()
        assert status(source)["home"] is None


def test_real_time_reports_leave_historical_fits_untouched(monkeypatch):
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    games = [game(i, 2025) for i in range(10)] + [game(i) for i in range(3)] + [game(3, final=False)]
    d = {g["id"]: result() for g in games if g["done"]}
    for i, g in enumerate(games[:-1]):
        d[g["id"]]["units"]["A"]["passers"] = {"22": 24} if i % 2 else {"22": 14, "42": 10}
    now = dt.datetime.fromisoformat(games[-1]["date"]) - dt.timedelta(days=2)
    train, test = shadow.batches(games, d, now)
    old = deepcopy(test)
    make = lambda report: next(
        iter(shadow.unit_candidates(train, test, report, now, units.next_games(games, now)))
    )[1]
    no = make(None)
    active = make(feed(now, "Active"))
    out = make(feed(now))
    assert no["combined"] == pytest.approx(active["reported"])
    assert no["combined"] == out["combined"]
    assert no["reported"] != pytest.approx(out["reported"])
    assert test == old
    assert no["availability"] is None
    # Even a successful forecast has no access to the coming game's box score.
    assert games[-1]["id"] not in d
    measured = result()
    measured["units"]["A"]["passers"] = {"42": 24}
    stats = evaluate.unit_panel([out], {out["id"]: measured})
    assert stats["passer_share"]["team_games"] == 2
    assert stats["passer_share"]["mae"]["reported"] == 0


def test_scoring_preserves_first_and_latest_status_per_game(tmp_path, monkeypatch):
    import json

    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    games = [game(i, 2025) for i in range(10)] + [game(i) for i in range(3)] + [game(3, final=False)]
    d = {g["id"]: result() for g in games}
    for i, g in enumerate(games[:-1]):
        d[g["id"]]["units"]["A"]["passers"] = {"22": 24} if i % 2 else {"22": 14, "42": 10}
    kickoff = dt.datetime.fromisoformat(games[-1]["date"])
    days = {}
    for offset, label in ((3, "Active"), (2, "Out")):
        now = kickoff - dt.timedelta(days=offset)
        train, test = shadow.batches(games, d, now)
        candidates = shadow.unit_candidates(train, test, feed(now, label), now, units.next_games(games, now))
        ledger = {}
        shadow.issue(ledger, candidates, now, lambda _: 0.55, lambda now=now: now)
        days[now.date().isoformat()] = ledger
    state = {"version": shadow.UNIT_VERSION, "days": days}
    data.write_json(tmp_path / "units-ledger.json", state)
    games[-1] = game(3)
    end = kickoff + dt.timedelta(days=1)

    # Move the clock only in the shadow module, keeping the test independent of today's date.
    class Fixed(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return end

    from types import SimpleNamespace

    monkeypatch.setattr(shadow, "dt", SimpleNamespace(datetime=Fixed, UTC=dt.UTC, timedelta=dt.timedelta))
    shadow.unit_run(games, d, end, tmp_path)
    scored = json.loads((tmp_path / "units-forward.json").read_text())
    for kind in ("first", "latest"):
        assert scored[kind]["status"] == {"settled": 1}
        assert scored[kind]["metrics"]["priced"]["n"] == 1
    assert scored["first"]["settled_coverage"]["adjusted_games"] == 0
    assert scored["latest"]["settled_coverage"]["adjusted_games"] == 1
    assert json.loads((tmp_path / "units-ledger.json").read_text()) == state
    latest = days[max(days)]
    next(iter(latest.values()))["availability"]["observed"] = end.isoformat()
    with pytest.raises(ValueError, match="availability times"):
        shadow.settle(latest, games, d, end)


def test_cache_upgrade_does_not_replace_archived_prices_or_plays(tmp_path, monkeypatch):
    g = game(0)
    old = result()
    old.pop("units")
    data.write_json(tmp_path / "results.json", {"version": data.CACHE_VERSION, "games": {g["id"]: old}})
    data.write_json(tmp_path / "schedule.json", {"games": [g], "observed": g["date"]})
    with pytest.raises(ValueError, match="Refresh NFL"):
        evaluate.load(tmp_path)
    monkeypatch.setattr(data, "schedule", lambda _: [g])
    monkeypatch.setattr(data, "fetch_result", lambda g: dict(result(), odds=None, plays=[]))
    data.refresh(tmp_path)
    _, cache, _ = evaluate.load(tmp_path)
    assert cache[g["id"]] == result()
