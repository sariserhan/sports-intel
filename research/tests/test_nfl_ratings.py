"""Winner models and prices must be reproducible with only pregame information."""

import datetime as dt
import io
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "multi"))
import nfl_ratings as ratings
import nfl_winners as winners
import us_analyst
import us_predictions
from nfl_data import write_json

HEADER = (
    "season,game_id,espn,gameday,gametime,home_team,away_team,home_score,away_score,"
    "location,spread_line,home_moneyline,away_moneyline\n"
)
FINAL = "2025,A,123,2025-12-01,20:00,KC,DEN,0,24,Home,3,-150,135\n"


def fixture(i, year=2025, final=True):
    date = dt.date(year, 9, 1) + dt.timedelta(weeks=i)
    return {
        "id": f"{year}-{i}",
        "date": f"{date}T17:00Z",
        "hid": "12",
        "aid": "7",
        "home": "Chiefs",
        "away": "Broncos",
        "league": "nfl",
        "sport": "football",
        "season": year,
        "state": "post" if final else "pre",
        "done": final,
        "hs": (30 if i % 2 else 10) if final else None,
        "as": 17 if final else None,
        **({"spread": 3.5 if i % 3 else -1.5, "archive_market": 0.6} if final else {}),
    }


def test_archive_normalizes_ids_and_ignores_future_prices():
    old = "2006,B,123,2006-10-10,18:00,SD,OAK,14,7,Neutral,-2,,\n"
    future = "2026,C,345,2026-12-01,20:00,KC,DEN,,,Home,6,-270,240\n"
    archive = ratings.parse_archive(io.StringIO(HEADER + old + FINAL + future))
    assert set(archive) == {"B", "123"}
    assert archive["123"]["date"] == "2025-12-02T01:00Z"
    assert archive["123"]["archive_market"] > 0.5
    assert archive["B"]["archive_market"] is None
    assert (archive["B"]["hid"], archive["B"]["aid"]) == ("24", "13")
    with pytest.raises(ValueError, match="duplicate"):
        ratings.parse_archive(io.StringIO(HEADER + FINAL * 2))


@pytest.mark.parametrize(
    "field,value",
    [("date", "2025-10-10T17:00Z"), ("hs", 0), ("aid", "6"), ("season", 2024)],
)
def test_disagreeing_results_are_never_used(field, value):
    game = fixture(0)
    with pytest.raises(ValueError, match="inconsistent"):
        ratings.history({game["id"]: dict(game, **{field: value})}, [game])


def test_past_spreads_enter_only_after_play_and_scores_are_capped():
    first = dict(fixture(0), hs=70, spread=6)
    second = dict(fixture(1), neutral=True)
    data = ratings.features([first, second])
    assert data[first["id"]] == {"margin": 2, "prior_lines": 2}
    assert data[second["id"]]["margin"] == pytest.approx(2 * 0.06 * 21)
    assert data[second["id"]]["prior_lines"] == pytest.approx(
        2 * (0.25 * 4 + 0.06 * 21)
    )
    assert data == ratings.features([first, dict(second, hs=0, spread=-20)])
    other = ratings.features([dict(first, spread=-6), second])[second["id"]]
    assert other["margin"] == data[second["id"]]["margin"]
    assert other["prior_lines"] != data[second["id"]]["prior_lines"]
    new = dict(fixture(0, 2026), neutral=True)
    assert ratings.features([first, new])[new["id"]]["margin"] == pytest.approx(
        0.06 * 21
    )
    with pytest.raises(ValueError, match="delay"):
        ratings.features([first, dict(second, date="2025-09-02T17:00Z")])


def test_fit_and_features_do_not_use_the_target_or_future(monkeypatch):
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    games = [fixture(i) for i in range(12)] + [fixture(i, 2026) for i in range(7)]
    cutoff = dt.date(2026, 9, 1)

    def run(batch):
        rows = ratings.rows(batch)
        out = ratings.predict(rows, cutoff, "2026-09")
        return {name: out[0][name] for name in ratings.RATINGS}, ratings.spread_slope(
            rows[1], cutoff
        )

    original = run(games)
    games[15] = dict(games[15], hs=0, spread=-18, archive_market=0.02)
    games[16] = dict(games[16], hs=55, spread=18, archive_market=0.98)
    assert run(games) == original
    with pytest.raises(ValueError, match="first day"):
        ratings.predict(ratings.rows(games), dt.date(2026, 9, 30), "2026-09")


def test_spread_fit_uses_results_available_at_month_start(monkeypatch):
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    base = [
        (fixture(1), {}, 0),
        (fixture(2), {}, 1),
        (dict(fixture(3), spread=4), {}, 1),
    ]
    late = (dict(fixture(4), date="2025-09-30T01:00Z", spread=16), {}, 0)
    early = dt.date(2025, 10, 1)
    assert ratings.spread_slope(base, early) == ratings.spread_slope(
        base + [late], early
    )
    assert ratings.spread_slope(
        base + [late], dt.date(2025, 10, 2)
    ) < ratings.spread_slope(base, early)


def test_missing_prices_ties_and_unmatched_predictions_do_not_count():
    assert ratings.price_forecast(None, 0, 0.15) == {}
    assert ratings.price_forecast(0.55, None, 0.15) == {}
    assert ratings.price_forecast(0.6, 0, 0.15)["blend"] == pytest.approx(0.55)
    with pytest.raises(ValueError):
        ratings.price_forecast(0.6, float("nan"), 0.15)
    r = dict(
        kickoff="2025-10-01T17:00Z",
        won=0,
        market=0.5,
        **ratings.price_forecast(0.5, -1, 0.15),
    )
    records = [r, dict(r, won=0.5), dict(r, won=None), dict(r, market=None)]
    assert ratings.price_panel(records, "market", True) == {"n": 0}
    report = ratings.price_panel(records, "market")
    assert report["n"] == 1
    assert report["scores"]["blend"]["correct"] == 1
    assert report["blend_accuracy_gain_over"]["market"]["changed"] == 1


def build_board(root, game, when, **changes):
    stamp = when.isoformat()
    g = {k: game[k] for k in ("id", "home", "away")}
    g.update(
        competition="nfl",
        kickoff=game["date"],
        legs=[
            {"m": "winner", "s": "home", "f": 0.6, "c": 0.58},
            {"m": "winner", "s": "away", "f": 0.4, "c": 0.40},
            {"m": "handicap", "s": "home", "l": -3.5},
        ],
    )
    actual = us_predictions.board_entry(g, 0.5, stamp)
    write_json(root.parent / "weekly.json", {"built": stamp, "board": {"games": [g]}})
    write_json(
        root.parent / "us_predictions.json",
        {"built": stamp, "games": [dict(actual, **changes)]},
    )


def test_board_compares_exact_snapshot_and_converts_home_handicap(tmp_path):
    root = tmp_path / "nfl"
    game = fixture(5, final=False)
    now = dt.datetime.fromisoformat(game["date"]) - dt.timedelta(days=1)
    build_board(root, game, now)
    quote = winners.quote(game, winners.board_prices(root, now))
    assert quote["points"] == 3.5
    assert quote["engine"] == round(0.58 / 0.98, 4)
    assert winners.board_prices(root, now + dt.timedelta(hours=4)) == {}
    assert winners.board_prices(root, now - dt.timedelta(minutes=1)) == {}
    for changes in (
        {"late": True},
        {"won": 1},
        {"engine": 0.8},
        {"away": "Different"},
        {"at": "old"},
    ):
        build_board(root, game, now, **changes)
        assert winners.board_prices(root, now) == {}


def test_daily_issuance_and_later_board_are_independent(tmp_path, monkeypatch):
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    past = [fixture(i) for i in range(12)] + [fixture(i, 2026) for i in range(3)]
    archive = {g["id"]: g for g in past}
    game = fixture(3, 2026, final=False)
    next_game = fixture(4, 2026, final=False)
    root = tmp_path / "nfl"
    now = dt.datetime.fromisoformat(game["date"]) - dt.timedelta(days=1)
    monkeypatch.setattr(winners.shadow, "pregame_summary", lambda _: None)
    monkeypatch.setattr(
        winners.us_games, "prices", lambda _: {"H": 1.8, "A": 2.0, "hcap": 2.0}
    )

    def issue(at):
        winners.run(past + [game, next_game], archive, at, root, clock=lambda: at)
        return json.loads((root / "ratings-ledger.json").read_text())

    first = issue(now)
    assert len(first["forecasts"]) == 1 and not first["board"]
    assert next(iter(first["forecasts"].values()))["points"] == -2.0
    later = now + dt.timedelta(hours=1)
    build_board(root, game, later)
    second = issue(later)
    assert first["forecasts"] == second["forecasts"]
    assert len(second["board"]) == 1
    assert issue(later + dt.timedelta(minutes=30)) == second
    final = fixture(3, 2026)
    archive[final["id"]] = final
    after = now + dt.timedelta(days=3)
    winners.run(past + [final], archive, after, root, clock=lambda: after)
    forward = json.loads((root / "ratings-forward.json").read_text())
    assert forward["status"] == forward["board_status"] == {"settled": 1}
    assert forward["metrics"]["board"]["n"] == 1
    assert forward["metrics"]["board"]["scores"]["engine"]["correct"] == 1
    assert json.loads((root / "ratings-ledger.json").read_text()) == second


def test_first_three_games_get_separate_forecasts_without_current_odds(monkeypatch):
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    previous = [fixture(i) for i in range(12)]
    opener = fixture(0, 2026, final=False)
    now = dt.datetime.fromisoformat(opener["date"]) - dt.timedelta(days=2)
    archive = {g["id"]: g for g in previous}
    # A later archive may contain the outcome. The live schedule still controls what is knowable.
    archive[opener["id"]] = fixture(0, 2026)
    upcoming, _ = winners.upcoming(previous + [opener], archive, now)
    assert len(upcoming) == 1
    row = upcoming[0]
    assert all(0 < row[k] < 1 for k in ratings.EARLY)
    assert "elo" not in row and row["won"] is None
    assert "archive_market" not in row
    batches = ratings.rows(previous + [fixture(i, 2026) for i in range(5)])
    replayed = ratings.predict(batches, dt.date(2026, 9, 1), "2026-09")
    matching = next(r for r in replayed if r["id"] == opener["id"])
    assert all(row[k] == matching[k] for k in ratings.EARLY)
    result = ratings.report(replayed, ())
    assert result["early"]["n"] == 3
    assert result["all"]["n"] == 2
    tie = fixture(1, 2026)
    tie["hs"] = tie["as"]
    _, _, early = ratings.rows(previous + [tie])
    assert tie["id"] not in {g["id"] for g, _, _ in early}


def test_public_fit_is_the_same_monthly_conversion_and_ignores_current_games(
    monkeypatch,
):
    monkeypatch.setitem(us_analyst.MIN_TRAIN, "football", 2)
    past = [fixture(i) for i in range(12)]
    cutoff = dt.date(2026, 9, 1)
    train = ratings.rows(past).extended
    archive = {g["id"]: g for g in past + [fixture(i, 2026) for i in range(10)]}
    assert ratings.board_slope(cutoff, lambda: archive) == ratings.spread_slope(
        train, cutoff
    )
    monkeypatch.setattr(
        ratings, "board_slope", lambda _: (_ for _ in ()).throw(OSError())
    )
    assert (
        us_predictions.nfl_slope(
            [{"competition": "nfl", "kickoff": "2026-10-01T12:00Z"}],
            "2026-09-01T12:00Z",
        )
        is None
    )


def test_public_blend_uses_same_board_and_freezes_while_picks_keep_calibrated_odds(
    tmp_path,
):
    game = fixture(0, 2026, final=False)
    now = dt.datetime.fromisoformat(game["date"]) - dt.timedelta(days=1)
    build_board(tmp_path / "nfl", game, now)
    board = json.loads((tmp_path / "weekly.json").read_text())["board"]["games"]
    leg = board[0]["legs"][-1]
    log, feed = us_predictions.build(board, [game], {}, {}, now.isoformat(), 0.15)
    pre = feed["games"][0]
    assert pre["nflBlend"] == round(ratings.price_forecast(0.6, 3.5, 0.15)["blend"], 4)
    assert pre["engine"] == round(0.58 / 0.98, 4)
    assert pre["market"] == 0.60
    assert pre["elo"] is None
    for invalid in (
        dict(leg, e=1),
        dict(leg, s="away"),
        dict(leg, l=None),
        dict(leg, l=float("nan")),
    ):
        changed = dict(board[0], legs=[*board[0]["legs"][:-1], invalid])
        _, missing = us_predictions.build(
            [changed], [game], {}, {}, now.isoformat(), 0.15
        )
        assert "nflBlend" not in missing["games"][0]
    _, stale = us_predictions.build(
        board, [dict(game, home="Another")], {}, {}, now.isoformat(), 0.15
    )
    assert "nflBlend" not in stale["games"][0]
    leg["l"] = 9.5
    final = fixture(0)
    final.update(season=2026, id=game["id"], date=game["date"])
    later = (now + dt.timedelta(days=2)).isoformat()
    _, scored = us_predictions.build(board, [final], {}, log, later, 0.05)
    assert scored["games"][0]["nflBlend"] == pre["nflBlend"]
    assert scored["record"]["nfl"]["nflBlend"]["n"] == 1
    assert scored["record"]["nfl"]["nflBlend"]["hit"] == 0
    rescheduled = dict(final, date=(now + dt.timedelta(hours=18)).isoformat())
    _, mismatched = us_predictions.build([], [rescheduled], {}, log, later)
    assert "nflBlend" not in mismatched["record"]["nfl"]
