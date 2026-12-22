"""NFL winner ratings. Only completed earlier games update team strength."""

import csv
import datetime as dt
import io
import json
import math
from collections import defaultdict
from typing import NamedTuple
from urllib.request import urlopen
from zoneinfo import ZoneInfo

import numpy as np
import us_analyst
from nfl_context import DELAY, day
from nfl_data import FIRST, OUT, write_json
from nfl_evaluate import load, market, panel, weekly_interval
from scipy.optimize import minimize_scalar
from scipy.special import expit
from us_games import decimal

SOURCE = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"
EASTERN = ZoneInfo("America/New_York")
# Stable ESPN IDs link franchises across moves. Older ESPN event IDs can collide.
TEAMS = {
    "ATL": "1",
    "BUF": "2",
    "CHI": "3",
    "CIN": "4",
    "CLE": "5",
    "DAL": "6",
    "DEN": "7",
    "DET": "8",
    "GB": "9",
    "TEN": "10",
    "IND": "11",
    "KC": "12",
    "LV": "13",
    "OAK": "13",
    "LA": "14",
    "STL": "14",
    "MIA": "15",
    "MIN": "16",
    "NE": "17",
    "NO": "18",
    "NYG": "19",
    "NYJ": "20",
    "PHI": "21",
    "ARI": "22",
    "PIT": "23",
    "LAC": "24",
    "SD": "24",
    "SF": "25",
    "SEA": "26",
    "TB": "27",
    "WAS": "28",
    "CAR": "29",
    "JAX": "30",
    "BAL": "33",
    "HOU": "34",
}
RATINGS = ("elo", "long_elo", "margin", "prior_lines", "average")
EARLY = ("home_rate", "margin", "prior_lines")
VERSION = "nfl-ratings-1"


def parse_archive(source):
    """Keep only historical fixtures, scores and prices. Ignore unplayed lines and lineups."""
    archive = {}
    for r in csv.DictReader(source):
        season = int(r["season"])
        if season < 2006 or not r["home_score"] or not r["away_score"]:
            continue
        event = r["espn"] if season >= FIRST else r["game_id"]
        if not event or event in archive:
            raise ValueError(f"Missing or duplicate NFL game ID {event}")
        when = dt.datetime.fromisoformat(r["gameday"] + "T" + r["gametime"]).replace(
            tzinfo=EASTERN
        )
        line = float(r["spread_line"])
        if not math.isfinite(line) or abs(line) > 50:
            raise ValueError(f"Invalid spread for {event}")
        odds = [r["home_moneyline"], r["away_moneyline"]]
        archive[event] = {
            "id": event,
            "date": when.astimezone(dt.UTC).strftime("%Y-%m-%dT%H:%MZ"),
            "league": "nfl",
            "sport": "football",
            "season": season,
            "hid": TEAMS[r["home_team"]],
            "aid": TEAMS[r["away_team"]],
            "hs": int(r["home_score"]),
            "as": int(r["away_score"]),
            "neutral": r["location"] == "Neutral",
            "spread": line,
            "archive_market": market(dict(zip(("H", "A"), map(decimal, odds))))
            if all(odds)
            else None,
        }
    return archive


def fetch_archive():
    with urlopen(SOURCE, timeout=30) as response:
        return parse_archive(io.TextIOWrapper(response, encoding="utf-8-sig"))


def history(archive, games):
    """Use ESPN as the authority on fixture, status, site and scores in overlapping seasons."""
    full = [g for g in archive.values() if g["season"] < FIRST]
    for g in games:
        if not g["done"]:
            full.append(g)
            continue
        old = archive.get(g["id"])
        if (
            not old
            or day(g) != day(old)
            or any(g[k] != old[k] for k in ("season", "hid", "aid", "hs", "as"))
        ):
            raise ValueError(f"Missing or inconsistent NFL history for {g['id']}")
        full.append(dict(g, spread=old["spread"], archive_market=old["archive_market"]))
    return sorted(full, key=lambda x: x["date"])


def surprise(actual, reference):
    return max(-21, min(21, actual - reference))


def features(games):
    """Two point ratings. The second incorporates the line from a game only after its result."""
    last = {}
    season = None
    margins, lines = defaultdict(float), defaultdict(float)
    out = {}
    for g in games:
        h, a = g["hid"], g["aid"]
        if h == a or g["id"] in out:
            raise ValueError("Invalid or duplicate NFL fixture")
        if any(t in last and last[t] + DELAY > day(g) for t in (h, a)):
            raise ValueError("NFL ratings would violate the result delay")
        if g["season"] != season:
            season = g["season"]
            for rating in (margins, lines):
                for team in rating:
                    rating[team] *= 0.5
        edge = 0.0 if g.get("neutral") else 2.0
        expected = margins[h] - margins[a] + edge
        prior = lines[h] - lines[a] + edge
        out[g["id"]] = {"margin": expected, "prior_lines": prior}
        if g["hs"] is None:
            continue
        last[h] = last[a] = day(g)
        actual = g["hs"] - g["as"]
        spread = g["spread"]  # positive for a home favourite

        change = 0.06 * surprise(actual, expected)
        update = 0.25 * (spread - prior) + 0.06 * surprise(actual, spread)
        margins[h] += change
        margins[a] -= change
        lines[h] += update
        lines[a] -= update
    return out


class Batches(NamedTuple):
    original: list
    extended: list
    early: list


def rows(full):
    """Original Elo has the same 2021 start as the earlier passing replay."""
    original = us_analyst.rows(
        [g for g in full if g["season"] >= FIRST], {}, upcoming=True
    )
    rating = features(full)
    extended = us_analyst.rows(full, {}, upcoming=True)
    long = [(g, dict(rating[g["id"]], long_elo=f["elo"]), y) for g, f, y in extended]
    ready = {g["id"] for g, _, _ in long}
    # The Analyst skips the first three games per team. Evaluate those fixtures
    # independently, after the first season of team ratings has been collected.
    early = []
    for g in full:
        if (
            g["season"] == 2006
            or g["id"] in ready
            or (g["hs"] is not None and g["hs"] == g["as"])
        ):
            continue
        outcome = None if g["hs"] is None else int(g["hs"] > g["as"])
        early.append((g, rating[g["id"]], outcome))
    return Batches(original, long, early)


def predict(batches, cutoff, month=None):
    """Month-start refit. Predict only unplayed games unless replaying a historical month."""
    forecasts = {}
    if month and cutoff.isoformat() != month + "-01":
        raise ValueError("Historical fits require the first day of the test month")
    columns = (
        ("elo",),
        ("long_elo", "margin", "prior_lines"),
        ("margin", "prior_lines"),
    )
    for batch, names in zip(batches, columns, strict=True):
        train = [r for r in batch if r[2] is not None and day(r[0]) + DELAY <= cutoff]
        if month is None:
            test = [r for r in batch if r[2] is None]
        else:
            test = [r for r in batch if r[2] is not None and r[0]["date"][:7] == month]
        if (
            not test
            or len(train) < us_analyst.MIN_TRAIN["football"]
            or len({r[2] for r in train}) < 2
        ):
            continue
        probs = {name: us_analyst.fit_predict(train, test, [name]) for name in names}
        if batch is batches.early:
            probs["home_rate"] = np.full(
                len(test), sum(r[2] for r in train) / len(train)
            )
        for i, (g, _, y) in enumerate(test):
            row = forecasts.setdefault(
                g["id"],
                {
                    "id": g["id"],
                    "season": g["season"],
                    "kickoff": g["date"],
                    "hid": g["hid"],
                    "aid": g["aid"],
                    "home": g["home"],
                    "away": g["away"],
                    "won": y,
                },
            )
            row.update({name: float(p[i]) for name, p in probs.items()})
    for row in forecasts.values():
        if "home_rate" in row:
            continue
        if "elo" not in row or "prior_lines" not in row:
            raise ValueError("Different NFL fixtures in matched forecast batches")
        row["average"] = (row["elo"] + row["prior_lines"]) / 2
    return list(forecasts.values())


def spread_slope(batch, cutoff):
    """Fit a symmetric conversion from the home favourite's points to a win chance."""
    train = [
        (g["spread"], y)
        for g, _, y in batch
        if y is not None
        and day(g) + DELAY <= cutoff
        and g.get("archive_market") is not None
    ]
    if len(train) < us_analyst.MIN_TRAIN["football"]:
        return None
    spread, won = np.array(train).T
    fit = minimize_scalar(
        lambda b: np.logaddexp(0, (1 - 2 * won) * spread * b).sum(),
        bounds=(0, 2),
        method="bounded",
    )
    if not fit.success:
        raise ValueError("NFL point spread fit failed")
    return float(fit.x)


def board_slope(cutoff, fetch=fetch_archive):
    """Same month-start fit as the private replay, independent of its caches and publication time."""
    if cutoff.day != 1:
        raise ValueError("NFL spread fit requires the first day of the month")
    history = sorted(
        (g for g in fetch().values() if day(g) + DELAY <= cutoff),
        key=lambda g: g["date"],
    )
    return spread_slope(us_analyst.rows(history, {}), cutoff)


def home_points(legs):
    """Convert an actual home handicap to the home team's expected point advantage."""
    for leg in legs:
        if leg["m"] == "handicap" and leg["s"] == "home" and not leg.get("e"):
            line = leg.get("l")
            if type(line) in (int, float) and abs(line) <= 50:
                return -float(line)
    return None


def price_forecast(moneyline, points, slope):
    """The two prices must come from the same snapshot. No estimate for a missing line."""
    if None in (moneyline, points, slope):
        return {}
    if not 0 < moneyline < 1 or not abs(points) <= 50 or not 0 <= slope <= 2:
        raise ValueError("Invalid NFL price inputs")
    p = float(expit(slope * points))
    return {"points": points, "spread_chance": p, "blend": (p + moneyline) / 2}


def comparison(group, names=RATINGS, focus="prior_lines"):
    if not group:
        return {"n": 0}
    result = panel(group, names, focus)
    correct = {
        name: np.array([int((r[name] >= 0.5) == r["won"]) for r in group])
        for name in names
    }
    for name, hits in correct.items():
        result["scores"][name]["correct"] = int(sum(hits))
    result[f"{focus}_accuracy_gain_over"] = {
        name: {
            "gain": round(float(np.mean(correct[focus] - hits)), 6),
            "changed": int(np.count_nonzero(correct[focus] != hits)),
            "ci95": weekly_interval(group, correct[focus] - hits),
        }
        for name, hits in correct.items()
        if name != focus
    }
    return result


def price_panel(settled, price, engine=False):
    names = [price, "spread_chance", "blend"]
    if engine:
        names.append("engine")
    paired = [
        r
        for r in settled
        if r.get("won") in (0, 1) and all(r.get(k) is not None for k in names)
    ]
    return comparison(paired, names, "blend")


def report(records, references):
    settled = [r for r in records if "elo" in r]
    early = [r for r in records if "home_rate" in r]
    return {
        "all": comparison(settled),
        "early": comparison(early, EARLY, "margin"),
        "early_priced": {
            name: comparison(
                [r for r in early if r.get(name) is not None], (*EARLY, name), "margin"
            )
            for name in references
        },
        "by_season": {
            str(year): comparison([r for r in settled if r["season"] == year])
            for year in sorted({r["season"] for r in settled})
        },
        **{
            name: comparison(
                [r for r in settled if r.get(name) is not None], (*RATINGS, name)
            )
            for name in references
        },
    }


def development_prices(batch):
    """Run the same price comparison on the earlier seasons used for model selection."""
    earlier = defaultdict(list)
    for g, _, y in batch:
        if (
            2012 <= g["season"] <= 2021
            and y is not None
            and g["archive_market"] is not None
        ):
            earlier[g["date"][:7]].append((g, y))
    priced = []
    for month, games in earlier.items():
        slope = spread_slope(batch, dt.date.fromisoformat(month + "-01"))
        for g, won in games:
            q = g["archive_market"]
            priced.append(
                {
                    "kickoff": g["date"],
                    "won": won,
                    "archive_market": q,
                    **price_forecast(q, g["spread"], slope),
                }
            )
    return price_panel(priced, "archive_market")


def replay(games, results, archive):
    full = history(archive, [g for g in games if g["done"]])
    batches = rows(full)
    forecasts = []
    for month in sorted({g["date"][:7] for g in full if g["date"][:7] >= "2022-09"}):
        cutoff = dt.date.fromisoformat(month + "-01")
        forecasts_month = predict(batches, cutoff, month)
        slope = spread_slope(batches.extended, cutoff)
        for r in forecasts_month:
            g = archive[r["id"]]
            r["market"] = market(results[r["id"]]["odds"])
            r["archive_market"] = g["archive_market"]
            r.update(price_forecast(g["archive_market"], g["spread"], slope))
        forecasts.extend(forecasts_month)
    metrics = report(forecasts, ("market", "archive_market"))
    metrics["development_prices"] = development_prices(batches.extended)
    metrics["all_prices"] = price_panel(forecasts, "archive_market")
    # The standard hit rate breaks a 50/50 price toward the home side.
    metrics["prices_without_pickems"] = price_panel(
        [r for r in forecasts if r["archive_market"] != 0.5], "archive_market"
    )
    regular = [r for r in forecasts if "elo" in r]
    metrics["prices"] = price_panel(regular, "archive_market")
    metrics["early_prices"] = price_panel(
        [r for r in forecasts if "home_rate" in r], "archive_market"
    )
    for season, group in metrics["by_season"].items():
        group["prices"] = price_panel(
            [r for r in regular if r["season"] == int(season)], "archive_market"
        )
    return forecasts, metrics


if __name__ == "__main__":
    games, results, observed = load()
    path = OUT / "ratings-history.json"
    archive = json.loads(path.read_text()) if path.exists() else {}
    if not archive or any(g["done"] and g["id"] not in archive for g in games):
        archive = fetch_archive()
    forecasts, metrics = replay(games, results, archive)
    write_json(path, archive)
    write_json(
        OUT / "ratings-replay.json",
        {
            "version": VERSION,
            "mode": "historical_replay",
            "observed": observed.isoformat(),
            "metrics": metrics,
            "forecasts": forecasts,
        },
    )
    print(json.dumps(metrics, indent=2))
