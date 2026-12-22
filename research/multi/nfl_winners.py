"""Issue the first private NFL rating and price comparison for each fixture."""

import argparse
import datetime as dt
import json

import nfl_ratings as ratings
import nfl_shadow as shadow
import us_games
import us_predictions
from nfl_data import OUT, refresh, write_json
from nfl_evaluate import load, market
from nfl_units import next_games


def board_prices(root, observed):
    """Match the actual predictions input to the spread in the same SportIntel build."""
    weekly = root.parent / "weekly.json"
    predictions = root.parent / "us_predictions.json"
    if not weekly.exists() or not predictions.exists():
        return {}
    board = json.loads(weekly.read_text())
    feed = json.loads(predictions.read_text())
    built = dt.datetime.fromisoformat(board["built"])
    at = dt.datetime.fromisoformat(feed["built"])
    if not built <= at <= observed or observed - built > dt.timedelta(hours=3):
        return {}
    by_id = {
        r["id"]: r for r in feed["games"] if r["league"] == "nfl" and not r.get("late")
    }
    prices = {}
    for g in board["board"]["games"]:
        if g["competition"] != "nfl" or g["id"] not in by_id:
            continue
        old = by_id[g["id"]]
        if old.get("at") != feed["built"] or "won" in old:
            continue
        check = us_predictions.board_entry(g, None, feed["built"])
        if not check or any(
            old[k] != check[k] for k in ("kickoff", "home", "away", "market", "engine")
        ):
            continue
        points = ratings.home_points(g["legs"])
        prices[(g["id"], g["kickoff"], g["home"], g["away"])] = {
            "source": "board",
            "market": old["market"],
            "engine": old["engine"],
            "points": points,
            "board_at": old["at"],
        }
    return prices


def board_key(game):
    return game["id"], game["date"], game["home"], game["away"]


def quote(game, board):
    if board_key(game) in board:
        return board[board_key(game)]
    # A separate ESPN quote is never treated as the published engine's probability.
    prices = us_games.prices(shadow.pregame_summary(game))
    handicap = (prices or {}).get("hcap")
    return {
        "source": "espn",
        "market": market(prices),
        "points": -float(handicap) if handicap is not None else None,
    }


def upcoming(games, archive, observed):
    if any(
        g["done"]
        and (g["state"] != "post" or dt.datetime.fromisoformat(g["date"]) >= observed)
        for g in games
    ):
        raise ValueError("Invalid final in NFL snapshot")
    # Like the original Analyst replay, check the two-day gap between kickoffs in
    # ratings.features. A confirmed final already in both feeds can be used today.
    finals = [g for g in games if g["done"]]
    next_by_team = next_games(games, observed)
    pending = [
        g
        for g in games
        if shadow.scheduled(g, observed)
        and all(next_by_team.get(g[k]) == g["id"] for k in ("hid", "aid"))
    ]
    batches = ratings.rows(ratings.history(archive, finals + pending))
    cutoff = observed.date().replace(day=1)
    forecasts = ratings.predict(batches, cutoff)
    slope = ratings.spread_slope(batches.extended, cutoff)
    return forecasts, slope


def summary(live, status, board_status, metrics):
    lines = [
        "## Private NFL winner comparison",
        "",
        (
            "First forecasts before game day. All chances refer to the home team. "
            "The blend averages the moneyline and spread probabilities. "
            "The ScoreVane comparison uses each game's first complete board quote, which may arrive later."
        ),
        "",
        "| Away at home | Elo | Margin | Prior spreads | Moneyline | Spread | Blend | ScoreVane |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for r in live:
        cells = [
            f"{r[k]:.1%}" if r.get(k) is not None else "—"
            for k in (
                "elo",
                "margin",
                "prior_lines",
                "market",
                "spread_chance",
                "blend",
                "engine",
            )
        ]
        lines.append(f"| {r['away']} at {r['home']} | " + " | ".join(cells) + " |")
    lines.extend(
        ["", ", ".join(f"{n} {k}" for k, n in status.items()) or "No forecasts issued."]
    )
    lines.append(
        f"{board_status.get('pending', 0)} matched board forecasts await results."
    )
    for name, label in (
        ("all", "Ratings after three games"),
        ("early", "Early games"),
        ("prices", "Paired prices"),
        ("board", "ScoreVane comparisons"),
    ):
        group = metrics[name]
        if not group["n"]:
            continue
        lines.extend(
            [
                "",
                f"### {label}",
                "",
                "| Model | Correct | Accuracy | Log loss |",
                "|---|---:|---:|---:|",
            ]
        )
        for model, score in group["scores"].items():
            lines.append(
                f"| {model} | {score['correct']}/{group['n']} | {score['accuracy']:.2%} "
                f"| {score['log_loss']:.5f} |"
            )
    return "\n".join(lines) + "\n"


def run(games, archive, observed, root=OUT, clock=lambda: dt.datetime.now(dt.UTC)):
    path = root / "ratings-ledger.json"
    state = (
        json.loads(path.read_text())
        if path.exists()
        else {"version": ratings.VERSION, "forecasts": {}}
    )
    if state["version"] != ratings.VERSION:
        raise ValueError("Incompatible NFL ratings ledger")
    ledger = state["forecasts"]
    # The board's window can be shorter than the eight-day NFL schedule. Keep its first
    # matched quote separately, without rewriting an earlier independent forecast.
    matched = state.setdefault("board", {})
    if any(
        shadow.key(row) != key for log in (ledger, matched) for key, row in log.items()
    ):
        raise ValueError("Invalid NFL ratings fixture")
    before = len(ledger), len(matched)
    by_id = {g["id"]: g for g in games}
    board = board_prices(root, observed)
    predictions, slope = upcoming(games, archive, observed)
    for row in predictions:
        game = by_id[row["id"]]
        fixture = shadow.key(row)
        if fixture in ledger and (fixture in matched or board_key(game) not in board):
            continue
        prices = quote(game, board)
        row.update(prices)
        row.update(ratings.price_forecast(prices["market"], prices["points"], slope))
        target = ledger if fixture not in ledger else matched
        if target is matched and "blend" not in row:
            continue
        shadow.issue(target, [(game, row)], observed, price=None, clock=clock)
        if (
            target is ledger
            and fixture in ledger
            and "engine" in row
            and "blend" in row
        ):
            matched[fixture] = ledger[fixture]
    now = clock()
    status, scored = shadow.settle(ledger, games, None, now)
    metrics = ratings.report(scored, ("market",))
    metrics["prices"] = ratings.price_panel(scored, "market")
    board_status, board_scored = shadow.settle(matched, games, None, now)
    metrics["board"] = ratings.price_panel(board_scored, "market", engine=True)
    live = [
        ledger[shadow.key(g)]
        for g in games
        if shadow.key(g) in ledger
        and g["state"] == "pre"
        and dt.datetime.fromisoformat(g["date"]) > now
    ]
    if not path.exists() or (len(ledger), len(matched)) != before:
        write_json(path, state)
    write_json(
        root / "ratings-forward.json",
        {
            "version": ratings.VERSION,
            "mode": "forward_shadow",
            "as_of": now.isoformat(),
            "games": live,
            "status": status,
            "board_status": board_status,
            "metrics": metrics,
        },
    )
    (root / "winners.md").write_text(summary(live, status, board_status, metrics))
    print(
        f"Private NFL ratings for {len(live)} games, {len(ledger) - before[0]} new forecasts, "
        f"{len(matched) - before[1]} new board comparisons"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--refresh", action="store_true", help="Refresh ESPN when running separately"
    )
    if parser.parse_args().refresh:
        refresh()
    games, _, observed = load()
    archive = ratings.fetch_archive()
    run(games, archive, observed)
    write_json(OUT / "ratings-history.json", archive)
