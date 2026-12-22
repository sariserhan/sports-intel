"""Matched NFL evaluation. Apply historical market prices only after prediction."""

import datetime as dt
import json
from collections import defaultdict

import numpy as np
from nfl_context import MODELS, replay, rows
from nfl_data import CACHE_VERSION, OUT, write_json
from nfl_units import UNIT_MODELS, eligible, projected_share
from us_engine import fair2


def load(root=OUT):
    cache = json.loads((root / "results.json").read_text())
    snapshot = json.loads((root / "schedule.json").read_text())
    if cache["version"] != CACHE_VERSION:
        raise ValueError("Incompatible NFL pass cache")
    if any(g["done"] and "units" not in cache["games"].get(g["id"], {}) for g in snapshot["games"]):
        raise ValueError("Refresh NFL game summaries with nfl_data.py before evaluating")
    return snapshot["games"], cache["games"], dt.datetime.fromisoformat(snapshot["observed"])


def market(prices):
    if not prices or min(prices.get("H") or 0, prices.get("A") or 0) <= 1:
        return None
    return fair2(prices["H"], prices["A"])[0]


def weekly_interval(group, delta):
    """Paired resampling of Wednesday–Tuesday UTC blocks to keep one NFL week together."""
    blocks = defaultdict(list)
    for i, r in enumerate(group):
        day = dt.date.fromisoformat(r["kickoff"][:10])
        blocks[(day - dt.date(2020, 1, 1)).days // 7].append(delta[i])
    n = len(blocks)
    if n < 2:
        return None
    totals = np.array([sum(v) for v in blocks.values()])
    sizes = np.array([len(v) for v in blocks.values()])
    take = np.random.default_rng(2027).integers(n, size=(5000, n))
    gains = totals[take].sum(axis=1) / sizes[take].sum(axis=1)
    return np.quantile(gains, [0.025, 0.975]).round(6).tolist()


def panel(group, names, focus="context"):
    if not group:
        return {"n": 0}
    y = np.array([r["won"] for r in group])
    scores, losses = {}, {}
    for name in names:
        p = np.array([r[name] for r in group])
        losses[name] = -np.log(np.clip(np.where(y == 1, p, 1 - p), 1e-9, 1))
        bins = np.minimum((p * 10).astype(int), 9)
        ece = np.abs(np.bincount(bins, weights=p - y)).sum() / len(y)
        scores[name] = {
            "log_loss": round(float(losses[name].mean()), 6),
            "accuracy": round(float(np.mean((p >= 0.5) == y)), 6),
            "brier": round(float(np.mean((p - y) ** 2)), 6),
            "ece10": round(float(ece), 6),
        }
    gains = {}
    for name in names:
        if name == focus:
            continue
        delta = losses[name] - losses[focus]
        gains[name] = {"gain": round(float(delta.mean()), 6), "ci95": weekly_interval(group, delta)}
    result = {"n": len(group), "scores": scores, f"{focus}_log_loss_gain_over": gains}
    if "protection" in names:
        delta = losses["elo"] - losses["protection"]
        result["protection_gain_over_elo"] = {
            "gain": round(float(delta.mean()), 6),
            "ci95": weekly_interval(group, delta),
        }
    return result


def actual_passing(row, result):
    if result["teams"] != [row["hid"], row["aid"]]:
        raise ValueError("NFL result belongs to different teams")
    out = {}
    for side, team in (("home", row["hid"]), ("away", row["aid"])):
        plays = [p for p in result["plays"] if p[0] == team]
        n = sum(p[-1] for p in plays)
        if not n:
            raise ValueError(f"No passing observations for {row['id']} {side}")
        out[side] = sum(p[-2] * p[-1] for p in plays) / n
    return out


def passing_panel(group):
    if not group:
        return {"team_games": 0}
    # Each team-game has equal weight. Keep both offenses in one block for resampling.
    errors = {}
    for name in ("league", "offense", "raw", "situation", "context"):
        errors[name] = np.array(
            [
                sum(abs(r["actual_passing"][side] - r["passing"][side][name]) for side in ("home", "away"))
                / 2
                for r in group
            ]
        )
    return {
        "team_games": 2 * len(group),
        "mae": {name: round(float(v.mean()), 6) for name, v in errors.items()},
        "context_mae_gain_ci95": {
            name: weekly_interval(group, v - errors["context"])
            for name, v in errors.items()
            if name != "context"
        },
    }


def unit_errors(row, result):
    """Compare first estimates with actual next-game opportunities, never backfill features."""
    units = result["units"]
    detail = row["units_detail"]
    for side, other, offense_id, defense_id in (
        ("home", "away", row["hid"], row["aid"]),
        ("away", "home", row["aid"], row["hid"]),
    ):
        attack, defense = detail[side], detail[other]
        offense, opponent = units[offense_id], units[defense_id]
        if offense["attempts"] and offense["passers"]:
            actual = offense["passers"].get(attack["passer_id"], 0) / offense["attempts"]
            estimates = {
                "last_game": attack["recent_share"],
                "window": attack["window_share"],
                "continuity": attack["lead_share"],
            }
            if "availability" in row:
                status = (row["availability"] or {}).get(side)
                estimates["reported"] = projected_share(attack, status)
            yield "passer_share", actual, estimates
        if None in (offense["attempts"], offense["sacks_allowed"]):
            continue
        n = offense["attempts"] + offense["sacks_allowed"]
        if n:
            for kind, events in (("hits", opponent["hits_made"]), ("sacks", offense["sacks_allowed"])):
                if events is None:
                    continue
                allowed, made = attack[kind + "_allowed"], defense[kind + "_made"]
                yield (
                    kind,
                    events / n,
                    {
                        "league": attack[kind + "_league"],
                        "protection": allowed,
                        "rush": made,
                        "matchup": (allowed + made) / 2,
                    },
                )


def unit_panel(group, results):
    errors = defaultdict(lambda: defaultdict(list))
    fixtures = defaultdict(list)
    for r in group:
        for target, actual, estimates in unit_errors(r, results[r["id"]]):
            fixtures[target].append(r)
            for source, estimated in estimates.items():
                errors[target][source].append(abs(actual - estimated))
    panels = {}
    for target, sources in errors.items():
        focus = "matchup" if target != "passer_share" else "continuity"
        panels[target] = {
            "team_games": len(fixtures[target]),
            "mae": {name: round(float(np.mean(values)), 6) for name, values in sources.items()},
            f"{focus}_mae_gain_ci95": {
                name: weekly_interval(fixtures[target], np.subtract(values, sources[focus]))
                for name, values in sources.items()
                if name != focus
            },
        }
    return panels


def report(forecasts, models=MODELS, focus="context", unit_results=None):
    settled = [r for r in forecasts if r.get("won") in (0, 1)]

    def compare(group):
        priced = [r for r in group if r.get("market") is not None]
        return {
            "all": panel(group, list(models), focus),
            "priced": panel(priced, [*models, "market"], focus),
            "passing": passing_panel(group),
            **({"unit_errors": unit_panel(group, unit_results)} if unit_results is not None else {}),
        }

    return {
        **compare(settled),
        "by_season": {
            str(year): compare([r for r in settled if r["season"] == year])
            for year in sorted({r["season"] for r in settled})
        },
    }


def evaluate(games, results, units=False):
    batch = rows(games, results)
    models, focus = (UNIT_MODELS, "combined") if units else (MODELS, "context")
    forecasts = replay(eligible(batch) if units else batch, models=models)
    for r in forecasts:
        r["market"] = market(results[r["id"]]["odds"])
        r["actual_passing"] = actual_passing(r, results[r["id"]])
    return forecasts, report(forecasts, models, focus, results if units else None)


if __name__ == "__main__":
    games, results, observed = load()
    predictions, metrics = evaluate(games, results)
    write_json(
        OUT / "replay.json",
        {
            "mode": "historical_replay",
            "observed": observed.isoformat(),
            "metrics": metrics,
            "forecasts": predictions,
        },
    )
    unit_predictions, comparisons = evaluate(games, results, units=True)
    write_json(
        OUT / "units-replay.json",
        {
            "mode": "historical_replay",
            "observed": observed.isoformat(),
            "metrics": comparisons,
            "forecasts": unit_predictions,
            "excluded_ids": sorted({r["id"] for r in predictions} - {r["id"] for r in unit_predictions}),
        },
    )
    print(json.dumps({"passing": metrics, "units": comparisons}, indent=2))
