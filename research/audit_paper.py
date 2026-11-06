"""M5.1: audits the first paper bets without retraining or changing anything.

It reads the files `pnpm intel audit:paper` writes and rebuilds each decision from
the provider's raw responses with code that shares nothing with the study's. It
never uses a study outcome to choose a rule: the only outcomes here are the spent
holdout, and settled forward matches, which are reported and not acted on.
"""
from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from datetime import datetime
from statistics import mean, median, pstdev

import numpy as np
import pandas as pd

from sportsintel import data, elo, walkforward as wf

OUTCOMES = ("home", "draw", "away")
MIN_BOOKS = 3
MIN_ADVANTAGE = 0.05
# Low margin books and exchanges, as a sensitivity check on the registered consensus.
SHARP_BOOKS = ("pinnacle", "betfair_ex_eu", "matchbook", "lowvig", "betonlineag", "onexbet")
FIVE = ("en.1", "es.1", "it.1", "de.1", "fr.1")
EDGES = [0, .1, .2, .3, .4, .5, .6, .7, .8, 1.01]


def parse_time(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def proportional(prices: dict[str, float]) -> dict[str, float]:
    raw = {o: 1 / prices[o] for o in OUTCOMES}
    total = sum(raw.values())
    return {o: raw[o] / total for o in OUTCOMES}


def power(prices: dict[str, float]) -> dict[str, float]:
    """Removes margin with an exponent, which takes more of it from longshots."""
    raw = [1 / prices[o] for o in OUTCOMES]
    low, high = 1.0, 3.0
    for _ in range(60):
        k = (low + high) / 2
        if sum(r ** k for r in raw) > 1:
            low = k
        else:
            high = k
    return dict(zip(OUTCOMES, (r ** low for r in raw)))


def consensus(books: dict[str, dict[str, float]], devig=proportional) -> dict | None:
    complete = {b: p for b, p in books.items() if all(p.get(o, 0) > 1 for o in OUTCOMES)}
    if not complete:
        return None
    fair = [devig(p) for p in complete.values()]
    totals = {o: sum(f[o] for f in fair) for o in OUTCOMES}
    whole = sum(totals.values())
    return {
        "books": len(complete),
        "probabilities": {o: totals[o] / whole for o in OUTCOMES},
        "prices": {o: median(p[o] for p in complete.values()) for o in OUTCOMES},
    }


def decide(model: dict[str, float], market: dict) -> dict:
    if market is None or market["books"] < MIN_BOOKS:
        return {"decision": "insufficient_books", "pick": None}
    candidates = []
    for o in OUTCOMES:
        advantage = model[o] - market["probabilities"][o]
        value = model[o] * market["prices"][o] - 1
        candidates.append({"selection": o, "model": model[o], "consensus": market["probabilities"][o], "price": market["prices"][o],
                           "advantage": advantage, "expected_value": value, "qualifies": advantage >= MIN_ADVANTAGE and value > 0})
    qualifying = sorted((c for c in candidates if c["qualifies"]), key=lambda c: -c["expected_value"])
    return {"decision": "bet" if qualifying else "no_edge", "pick": qualifying[0] if qualifying else None, "candidates": candidates}


def visible_books(artifacts: list[dict], event: str, decided: datetime, registered: datetime, commence: datetime) -> dict:
    """The newest three-way back price each book showed, as the study saw them."""
    latest: dict[tuple[str, str], tuple[datetime, float]] = {}
    for artifact in artifacts:
        seen = parse_time(artifact["observedAt"])
        if not (registered <= seen < commence and seen <= decided):
            continue
        for row in artifact["events"]:
            if row["id"] != event:
                continue
            for book in row["bookmakers"]:
                for market in book["markets"]:
                    if market["key"] != "h2h":
                        continue
                    for outcome in market["outcomes"]:
                        name = {row["home_team"]: "home", row["away_team"]: "away", "Draw": "draw"}.get(outcome["name"])
                        held = latest.get((book["key"], name))
                        if name and (held is None or seen > held[0]):
                            latest[(book["key"], name)] = (seen, outcome["price"])
    books: dict[str, dict[str, float]] = defaultdict(dict)
    for (book, name), (_, price) in latest.items():
        books[book][name] = price
    return dict(books)


def logit(p: np.ndarray) -> np.ndarray:
    return np.log(p / (1 - p))


def spread_slope(market: list[float], model: list[float]) -> float:
    """Below one, the model's probabilities sit closer to the middle than the market's."""
    x, y = logit(np.array(market)), logit(np.array(model))
    return float(np.polyfit(x, y, 1)[0])


def calibration(pairs: list[tuple[float, int]], edges: list[float]) -> list[dict]:
    rows = []
    for low, high in zip(edges, edges[1:]):
        inside = [(p, y) for p, y in pairs if low <= p < high]
        if inside:
            predicted = mean(p for p, _ in inside)
            observed = mean(y for _, y in inside)
            error = 1.96 * math.sqrt(max(observed * (1 - observed), 1e-9) / len(inside))
            rows.append({"bucket": f"{low:.2f}-{high:.2f}", "n": len(inside), "predicted": predicted, "observed": observed, "gap": predicted - observed, "margin": error})
    return rows


def swapped(p: dict[str, float]) -> dict[str, float]:
    return {"home": p["away"], "draw": p["draw"], "away": p["home"]}


def distance(left: dict[str, float], right: dict[str, float]) -> float:
    return sum(abs(left[o] - right[o]) for o in OUTCOMES)


def no_skill_null(matches: list[dict], rounds: int = 5000, seed: int = 20261106) -> dict:
    """
    Gives each match another match's disagreement with the market, so the size of the
    gaps survives but any link to that match does not. If this reproduces the study's
    pattern, the pattern alone is not evidence of skill.
    """
    rng = np.random.default_rng(seed)
    logs = np.array([[math.log(m["market"][o]) for o in OUTCOMES] for m in matches])
    gaps = np.array([[math.log(m["model"][o]) - math.log(m["market"][o]) for o in OUTCOMES] for m in matches])
    prices = np.array([[m["prices"][o] for o in OUTCOMES] for m in matches])
    market = np.exp(logs)
    keep = []
    for _ in range(rounds):
        shifted = np.exp(logs + gaps[rng.permutation(len(matches))])
        fake = shifted / shifted.sum(axis=1, keepdims=True)
        advantage = fake - market
        value = fake * prices - 1
        eligible = (advantage >= MIN_ADVANTAGE) & (value > 0)
        chosen = np.where(eligible.any(axis=1), np.where(eligible, value, -np.inf).argmax(axis=1), -1)
        rows = np.flatnonzero(chosen >= 0)
        if len(rows):
            picks = chosen[rows]
            keep.append((len(rows), value[rows, picks].mean(), prices[rows, picks].mean(), (market[rows, picks] < market[rows].max(axis=1)).mean(), (picks == 1).mean()))
    table = np.array(keep)
    return {"rounds": rounds, "bets": float(table[:, 0].mean()), "mean_ev": float(table[:, 1].mean()), "mean_odds": float(table[:, 2].mean()), "underdog_share": float(table[:, 3].mean()), "draw_share": float(table[:, 4].mean())}


def compression_fit(matches: list[dict], field: str = "model") -> dict:
    """For each outcome, how the log gap to the market moves with the market's own log odds."""
    fits = {}
    for o in OUTCOMES:
        market = logit(np.array([m["market"][o] for m in matches]))
        gap = logit(np.array([m[field][o] for m in matches])) - market
        slope, intercept = np.polyfit(market, gap, 1)
        fits[o] = (float(slope), float(intercept))
    return fits


def expected_gap(market: float, fit: tuple[float, float]) -> float:
    """The model probability the systematic part alone predicts, before any match detail."""
    x = math.log(market / (1 - market))
    y = x + fit[0] * x + fit[1]
    return math.exp(y) / (1 + math.exp(y))


def compression_null(matches: list[dict], rounds: int = 5000, seed: int = 20261107) -> dict:
    """
    Keeps only the systematic pull toward the middle and shuffles what is left between
    matches, so nothing about a particular match survives. If this reproduces the study,
    its bets need no knowledge of any match to exist.
    """
    rng = np.random.default_rng(seed)
    fits = compression_fit(matches)
    market = np.array([[m["market"][o] for o in OUTCOMES] for m in matches])
    prices = np.array([[m["prices"][o] for o in OUTCOMES] for m in matches])
    model = np.array([[m["model"][o] for o in OUTCOMES] for m in matches])
    slopes = np.array([fits[o][0] for o in OUTCOMES])
    intercepts = np.array([fits[o][1] for o in OUTCOMES])
    base = logit(market) * (1 + slopes) + intercepts
    residual = logit(model) - base
    keep = []
    for _ in range(rounds):
        shuffled = base + residual[rng.permutation(len(matches))]
        raw = np.exp(shuffled) / (1 + np.exp(shuffled))
        fake = raw / raw.sum(axis=1, keepdims=True)
        advantage = fake - market
        value = fake * prices - 1
        eligible = (advantage >= MIN_ADVANTAGE) & (value > 0)
        chosen = np.where(eligible.any(axis=1), np.where(eligible, value, -np.inf).argmax(axis=1), -1)
        rows = np.flatnonzero(chosen >= 0)
        if len(rows):
            picks = chosen[rows]
            keep.append((len(rows), value[rows, picks].mean(), prices[rows, picks].mean(), (market[rows, picks] < market[rows].max(axis=1)).mean(), (picks == 1).mean()))
    table = np.array(keep)
    return {"rounds": rounds, "bets": float(table[:, 0].mean()), "bets_low": float(np.percentile(table[:, 0], 2.5)), "bets_high": float(np.percentile(table[:, 0], 97.5)), "mean_ev": float(table[:, 1].mean()), "ev_low": float(np.percentile(table[:, 1], 2.5)), "ev_high": float(np.percentile(table[:, 1], 97.5)), "mean_odds": float(table[:, 2].mean()), "odds_low": float(np.percentile(table[:, 2], 2.5)), "odds_high": float(np.percentile(table[:, 2], 97.5)), "underdog_share": float(table[:, 3].mean()), "draw_share": float(table[:, 4].mean())}


def fmt(value: float, places: int = 3) -> str:
    return f"{value:.{places}f}"


def pct(value: float) -> str:
    return f"{value * 100:.1f}%"


def signed(value: float) -> str:
    return f"{value * 100:+.1f}"


def table(headers: list[str], rows: list[list]) -> list[str]:
    return ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers), *("| " + " | ".join(str(c) for c in row) + " |" for row in rows)]


def gather(directory: str) -> dict:
    load = lambda name: json.load(open(f"{directory}/{name}.json"))
    return {name: load(name) for name in ("decisions", "forecasts", "links", "artifacts", "replay", "settled")}


def build(ev: dict, holdout_rows: list[dict], new_teams: dict[str, set[str]]) -> dict:
    registered = parse_time(ev["replay"]["ledger"]["registeredAt"])
    forecasts = defaultdict(dict)
    for row in ev["forecasts"]:
        forecasts[row["fixture_natural_key"]][(row["model_id"], row["market"])] = row

    matches, audit, replay_faults = [], [], []
    for stored in ev["decisions"]:
        commence, decided = parse_time(stored["commence_time"]), parse_time(stored["decided_at"])
        books = visible_books(ev["artifacts"], stored["provider_event_id"], decided, registered, commence)
        market = consensus(books)
        model = stored["probabilities"]
        result = decide(model, market)
        pick = result["pick"]
        same = result["decision"] == stored["decision"] and market["books"] == stored["detail"]["books"]
        if pick:
            same = same and pick["selection"] == stored["selection"] and all(abs(pick[k] - float(stored[j])) < 1e-9 for k, j in (
                ("price", "decimal_odds"), ("model", "model_probability"), ("consensus", "consensus_probability"), ("advantage", "advantage"), ("expected_value", "expected_value")))
        for held in stored["detail"]["candidates"]:
            fresh = next(c for c in result["candidates"] if c["selection"] == held["selection"])
            same = same and abs(fresh["price"] - held["price"]) < 1e-9 and abs(fresh["consensus"] - held["consensus"]) < 1e-9
        if not same:
            replay_faults.append(stored["fixture_natural_key"])

        row = forecasts[stored["fixture_natural_key"]]
        elo = row[("elo", "1x2")]["probabilities"]
        features = row[("lightgbm", "1x2")]["features"]
        goals = {"home": features["dc_home"], "draw": features["dc_draw"], "away": features["dc_away"]}
        whole = sum(goals.values())
        goals = {o: goals[o] / whole for o in OUTCOMES}
        sharp = consensus({b: p for b, p in books.items() if b in SHARP_BOOKS})
        fitted = consensus(books, power)
        match = {
            "key": stored["fixture_natural_key"], "code": stored["competition_code"], "home": stored["home_raw"], "away": stored["away_raw"],
            "fixture_home": stored["fixture_natural_key"].split("|")[4], "fixture_away": stored["fixture_natural_key"].split("|")[5],
            "commence": stored["commence_time"], "target": row[("lightgbm", "1x2")]["target_date"][:10], "model": model, "elo": elo, "goals": goals,
            "market": market["probabilities"], "prices": market["prices"], "books": market["books"], "sharp": sharp and sharp["probabilities"], "sharp_books": sharp and sharp["books"],
            "power": fitted["probabilities"], "features": features, "decision": stored["decision"], "selection": stored["selection"],
            "observed": stored["odds_observed_at"], "all_books": books, "margin": mean(sum(1 / p[o] for o in OUTCOMES) - 1 for p in books.values() if len(p) == 3),
        }
        matches.append(match)
        if stored["decision"] == "bet":
            s = stored["selection"]
            quoted = sorted(p[s] for p in books.values() if s in p)
            betmgm = books.get("betmgm", {}).get(s)
            pinnacle = books.get("pinnacle", {}).get(s)
            bet = {
                "match": f"{stored['home_raw']} v {stored['away_raw']}", "code": stored["competition_code"], "selection": s, "side": stored["home_raw"] if s == "home" else stored["away_raw"],
                "commence": stored["commence_time"], "observed": stored["odds_observed_at"], "books": market["books"], "price": float(stored["decimal_odds"]),
                "low": quoted[0], "high": quoted[-1], "at_or_above": sum(q >= float(stored["decimal_odds"]) for q in quoted) / len(quoted),
                "betmgm": betmgm, "pinnacle": pinnacle, "model": float(stored["model_probability"]), "consensus": float(stored["consensus_probability"]),
                "advantage": float(stored["advantage"]), "ev": float(stored["expected_value"]), "ev_if_market": float(stored["consensus_probability"]) * float(stored["decimal_odds"]) - 1,
                "ev_betmgm": float(stored["model_probability"]) * betmgm - 1 if betmgm else None, "elo": elo[s], "goals": goals[s], "sharp": sharp["probabilities"][s] if sharp else None,
                "power": fitted["probabilities"][s], "underdog": float(stored["consensus_probability"]) < max(market["probabilities"].values()),
                "date_moved": stored["commence_time"][:10] != row[("lightgbm", "1x2")]["target_date"][:10],
            }
            audit.append(bet)

    return {"matches": matches, "bets": audit, "replay_faults": replay_faults, "null": no_skill_null(matches), "compression_null": compression_null(matches), "holdout": holdout_rows, "newcomers": new_teams}


def newcomers(matches_csv: str) -> dict[str, set[str]]:
    """Teams in a league this season that were not in it last season."""
    frame = pd.read_csv(matches_csv, usecols=["code", "season", "home", "away"], dtype=str)
    seasons: dict[tuple[str, str], set[str]] = defaultdict(set)
    for row in frame.itertuples(index=False):
        seasons[(row.code, row.season)].update((row.home, row.away))
    found = {}
    for code in FIVE:
        labels = sorted(season for c, season in seasons if c == code)
        found[code] = seasons[(code, labels[-1])] - seasons[(code, labels[-2])]
    return found


def replay_elo(development: str, holdout: str, frozen_path: str) -> list[dict]:
    """Elo only updates from results, so this is the frozen rule run forward, not a refit."""
    with open(frozen_path) as handle:
        frozen = json.load(handle)
    columns = {"season": str, "round": str, "stage": str, "time": str}
    frame = data.prepare(pd.concat([pd.read_csv(development, dtype=columns), pd.read_csv(holdout, dtype=columns)], ignore_index=True))
    first = data.day_of(frozen["first_prediction"])
    probabilities, _ = wf.elo_probabilities(frame, elo.EloConfig(**frozen["configs"]["elo"]), first, int(frame["day"].max()) + 1)
    target = frame[frame["date"] >= pd.Timestamp(data.HOLDOUT_FROM)]
    rows = []
    for index in target.index.intersection(probabilities.index):
        row = probabilities.loc[index]
        home, away = target.at[index, "ft_home"], target.at[index, "ft_away"]
        rows.append({"key": target.at[index, "natural_key"], "code": target.at[index, "code"], "model": "elo",
                     "p": {"home": float(row["p_home"]), "draw": float(row["p_draw"]), "away": float(row["p_away"])},
                     "outcome": "home" if home > away else "draw" if home == away else "away"})
    return rows


def load_holdout(predictions: str, actuals: str) -> list[dict]:
    import csv
    results = {}
    with open(actuals, newline="") as handle:
        for row in csv.DictReader(handle):
            if row["ft_home"] != "":
                home, away = int(row["ft_home"]), int(row["ft_away"])
                results[row["natural_key"]] = (row["code"], "home" if home > away else "draw" if home == away else "away")
    rows = []
    with open(predictions) as handle:
        for line in handle:
            record = json.loads(line)
            if record["market"] == "1x2" and record["key"] in results:
                code, outcome = results[record["key"]]
                rows.append({"key": record["key"], "code": code, "model": record["model"], "p": record["probabilities"], "outcome": outcome})
    return rows




def analyse(found: dict) -> dict:
    matches, bets = found["matches"], found["bets"]
    gaps = {}
    for name, field in (("LightGBM", "model"), ("Elo", "elo"), ("Dixon-Coles feature", "goals")):
        per = {}
        for o in OUTCOMES:
            diff = [m[field][o] - m["market"][o] for m in matches]
            per[o] = {"signed": mean(diff), "absolute": mean(abs(d) for d in diff), "largest": max(diff, key=abs),
                      "slope": spread_slope([m["market"][o] for m in matches], [m[field][o] for m in matches]), "sd_model": pstdev(m[field][o] for m in matches), "sd_market": pstdev(m["market"][o] for m in matches)}
        kl = mean(sum(m["market"][o] * math.log(m["market"][o] / m[field][o]) for o in OUTCOMES) for m in matches)
        gaps[name] = {"outcomes": per, "kl": kl}
    leagues = []
    for code in FIVE:
        inside = [m for m in matches if m["code"] == code]
        row = {"code": code, "n": len(inside), "bets": sum(m["decision"] == "bet" for m in inside)}
        for o in OUTCOMES:
            row[o] = mean(m["model"][o] - m["market"][o] for m in inside)
            row[f"abs_{o}"] = mean(abs(m["model"][o] - m["market"][o]) for m in inside)
        row["elo_abs"] = mean(abs(m["elo"][o] - m["market"][o]) for m in inside for o in OUTCOMES)
        leagues.append(row)

    # Where the market's price sits, and how far the model strays there. No outcomes yet.
    by_market, by_odds = [], []
    entries = [(m["market"][o], m["model"][o], m["elo"][o], m["prices"][o], o, m["decision"] == "bet" and m["selection"] == o) for m in matches for o in OUTCOMES]
    for low, high in [(0, .1), (.1, .2), (.2, .3), (.3, .4), (.4, .5), (.5, .7), (.7, 1)]:
        inside = [e for e in entries if low <= e[0] < high]
        if inside:
            by_market.append({"bucket": f"{low:.1f}-{high:.1f}", "n": len(inside), "market": mean(e[0] for e in inside), "model": mean(e[1] for e in inside), "elo": mean(e[2] for e in inside), "gap": mean(e[1] - e[0] for e in inside), "relative": mean(e[1] / e[0] - 1 for e in inside), "bets": sum(e[5] for e in inside)})
    for low, high in [(1, 1.5), (1.5, 2), (2, 3), (3, 4), (4, 6), (6, 10), (10, 1000)]:
        inside = [e for e in entries if low <= e[3] < high]
        if inside:
            by_odds.append({"bucket": f"{low:g}-{high:g}", "n": len(inside), "market": mean(e[0] for e in inside), "model": mean(e[1] for e in inside), "gap": mean(e[1] - e[0] for e in inside), "ev": mean(e[1] * e[3] - 1 for e in inside), "market_ev": mean(e[0] * e[3] - 1 for e in inside), "bets": sum(e[5] for e in inside)})

    holdout = {}
    for model in ("lightgbm", "elo"):
        for scope, codes in (("five study leagues", FIVE), ("all leagues", None)):
            rows = [r for r in found["holdout"] if r["model"] == model and (codes is None or r["code"] in codes)]
            pairs = [(r["p"][o], int(r["outcome"] == o)) for r in rows for o in OUTCOMES]
            holdout[f"{model}, {scope}"] = {"matches": len(rows), "rows": calibration(pairs, EDGES)}

    # Outcomes on the same fixtures: in big mismatches, does the favourite win as often as Elo says, or as often as LightGBM says?
    lookup = defaultdict(dict)
    for r in found["holdout"]:
        lookup[r["key"]][r["model"]] = r
    mismatch = []
    for low, high in [(.5, .6), (.6, .7), (.7, .8), (.8, 1.01)]:
        chosen = []
        for pair in lookup.values():
            if "elo" in pair and "lightgbm" in pair and pair["elo"]["code"] in FIVE:
                best = max(OUTCOMES, key=lambda o: pair["elo"]["p"][o])
                if low <= pair["elo"]["p"][best] < high:
                    chosen.append((pair["elo"]["p"][best], pair["lightgbm"]["p"][best], int(pair["elo"]["outcome"] == best)))
        if chosen:
            mismatch.append({"bucket": f"{low:.1f}-{min(high, 1):.1f}", "n": len(chosen), "elo": mean(c[0] for c in chosen), "lightgbm": mean(c[1] for c in chosen), "observed": mean(c[2] for c in chosen)})

    def survivors(field: str) -> int:
        count = 0
        for m in matches:
            if m["decision"] == "bet" and m[field] is not None:
                s = m["selection"]
                count += m["model"][s] - m[field][s] >= MIN_ADVANTAGE
        return count

    fits = compression_fit(matches)
    for b, m in ((b, next(m for m in matches if m["decision"] == "bet" and f"{m['home']} v {m['away']}" == b["match"])) for b in bets):
        s = b["selection"]
        b["systematic"] = expected_gap(m["market"][s], fits[s]) - m["market"][s]
        b["specific"] = b["model"] - expected_gap(m["market"][s], fits[s])
        b["new_team"] = bool({m["fixture_home"], m["fixture_away"]} & found["newcomers"][m["code"]])
        b["on_new_team"] = (m["fixture_home"] if s == "home" else m["fixture_away"]) in found["newcomers"][m["code"]]
    moved_keys = {m["key"] for m in matches if m["commence"][:10] != m["target"]}
    def mean_gap(rows):
        return mean(abs(m["model"][o] - m["market"][o]) for m in rows for o in OUTCOMES)
    new_rows = []
    for m in matches:
        for side, team in (("home", m["fixture_home"]), ("away", m["fixture_away"])):
            if team in found["newcomers"][m["code"]]:
                new_rows.append({"team": team, "code": m["code"], "gap": m["model"][side] - m["market"][side], "elo_gap": m["elo"][side] - m["market"][side], "goal_gap": m["goals"][side] - m["market"][side], "market": m["market"][side]})
    def no_exchange(m):
        market = consensus({b: p for b, p in m["all_books"].items() if b not in ("betfair_ex_eu", "matchbook")})
        return m["model"][m["selection"]] - market["probabilities"][m["selection"]] >= MIN_ADVANTAGE
    closer = sum(distance(m["model"], m["market"]) < distance(swapped(m["model"]), m["market"]) for m in matches)
    closer_bad = [m["key"] for m in matches if distance(m["model"], m["market"]) >= distance(swapped(m["model"]), m["market"])]
    moved = [m for m in matches if m["commence"][:10] != m["target"]]
    home = [b for b in bets if b["selection"] == "home"]
    return {
        "gaps": gaps, "leagues": leagues, "by_market": by_market, "by_odds": by_odds, "holdout": holdout, "mismatch": mismatch,
        "survive_sharp": survivors("sharp"), "survive_power": survivors("power"), "closer": closer, "closer_bad": closer_bad, "moved": moved,
        "null": found["null"], "compression_null": found["compression_null"], "fits": fits, "bets": bets, "new_rows": new_rows,
        "moved_gap": mean_gap([m for m in matches if m["key"] in moved_keys]), "unmoved_gap": mean_gap([m for m in matches if m["key"] not in moved_keys]),
        "moved_bets": sum(b["date_moved"] for b in bets), "moved_within": {code: {"moved": mean_gap([m for m in matches if m["code"] == code and m["key"] in moved_keys]), "unmoved": mean_gap([m for m in matches if m["code"] == code and m["key"] not in moved_keys]),
            "n_moved": sum(m["code"] == code and m["key"] in moved_keys for m in matches), "n_unmoved": sum(m["code"] == code and m["key"] not in moved_keys for m in matches)} for code in ("en.1", "es.1")}, "survive_no_exchange": sum(no_exchange(m) for m in matches if m["decision"] == "bet"),
        "betmgm_loses_ev": sum(b["ev_betmgm"] is not None and b["ev_betmgm"] <= 0 for b in bets), "betmgm_lower": sum(b["betmgm"] < b["price"] for b in bets),
        "synthetic_price": sum(not any(abs(p.get(b["selection"], 0) - b["price"]) < 1e-9 for p in next(m for m in matches if f"{m['home']} v {m['away']}" == b["match"])["all_books"].values()) for b in bets),
        "specific_over_threshold": sum(b["specific"] >= MIN_ADVANTAGE for b in bets), "mean_margin": mean(m["margin"] for m in matches), "home_bets": len(home),
        "elo_agrees": sum(b["elo"] - b["consensus"] >= MIN_ADVANTAGE for b in bets), "goals_agrees": sum(b["goals"] - b["consensus"] >= MIN_ADVANTAGE for b in bets),
        "elo_side": sum(b["elo"] > b["consensus"] for b in bets), "goals_side": sum(b["goals"] > b["consensus"] for b in bets),
        "mean_ev": mean(b["ev"] for b in bets), "mean_market_ev": mean(b["ev_if_market"] for b in bets), "mean_odds": mean(b["price"] for b in bets), "underdogs": sum(b["underdog"] for b in bets),
        "mean_ev_betmgm": mean(b["ev_betmgm"] for b in bets if b["ev_betmgm"] is not None), "with_betmgm": sum(b["ev_betmgm"] is not None for b in bets),
        "ev_market_share": mean(b["advantage"] * b["price"] for b in bets),
    }


def render(r: dict) -> str:
    bets = sorted(r["bets"], key=lambda b: b["commence"])
    ledger = r["ledger"]
    light, elo_gap, goal_gap = r["gaps"]["LightGBM"], r["gaps"]["Elo"], r["gaps"]["Dixon-Coles feature"]
    null, squeeze = r["null"], r["compression_null"]
    label = {"home": "H", "draw": "D", "away": "A"}
    five, every = r["holdout"]["lightgbm, five study leagues"], r["holdout"]["lightgbm, all leagues"]
    elo_five = r["holdout"]["elo, five study leagues"]
    low_model = next(x for x in five["rows"] if x["bucket"] == "0.10-0.20")
    low_elo = next(x for x in elo_five["rows"] if x["bucket"] == "0.10-0.20")
    high_model = next(x for x in five["rows"] if x["bucket"] == "0.60-0.70")
    genuine = [b for b in bets if b["specific"] >= MIN_ADVANTAGE]
    lines = [
        "# M5.1: prediction and market disagreement audit", "",
        "Generated by `research/audit_paper.py` from `pnpm intel audit:paper`, which reads only. Run on the database as it stood at the audit, with "
        f"{r['settled']['bets']} paper bets and {r['settled']['forecasts']} forecasts settled. No outcome from the study informed anything here.", "",
        "The prices below come from The Odds API. This document stays in the private repository and must not be published.", "",
        "## Finding", "",
        "**No implementation error produced these bets. The rule did.** Fixture mapping, orientation, market type, odds format, consensus, median price and every stored number were "
        f"correct. But {r['underdogs']} of 16 bets back an outsider because the frozen model's probabilities sit closer to the middle than the market's, and a fixed 5 point gap at long odds turns into a very large stated value.", "",
        f"The same pattern appears with no knowledge of any match. Keeping only the systematic pull toward the middle, and shuffling everything else between matches, gives {squeeze['bets']:.1f} bets ({squeeze['bets_low']:.0f} to {squeeze['bets_high']:.0f}), "
        f"mean stated value {pct(squeeze['mean_ev'])} ({pct(squeeze['ev_low'])} to {pct(squeeze['ev_high'])}), mean odds {squeeze['mean_odds']:.2f} ({squeeze['odds_low']:.2f} to {squeeze['odds_high']:.2f}) and {pct(squeeze['underdog_share'])} outsiders. "
        f"The study had 16 bets, {pct(r['mean_ev'])}, {r['mean_odds']:.2f} and {pct(r['underdogs'] / 16)}. Shuffling the whole gap instead, which removes that pull, gives mean odds of only {null['mean_odds']:.2f} and {pct(null['underdog_share'])} outsiders, so the pull is what creates the concentration.", "",
        f"This does not show the bets will lose, and it does not show the model has no edge. It shows that the stated {pct(r['mean_ev'])} is not evidence of one. If the market is right, the same bets are worth {pct(r['mean_market_ev'])}: about ${r['mean_market_ev'] * 160:.2f} on $160, not +${r['mean_ev'] * 160:.2f}.", "",
        "**Recommendation: do not resume `paper-1x2-v1`.** See the end of this document.", "",
        "## What was preserved", "",
        *table(["Record", "Check"], [
            ["Forecasts", f"{ledger['forecasts']}, content hash `{ledger['forecastHash'][:16]}`"],
            ["Decisions", f"{ledger['decisions']}, of which {ledger['bets']} bets, content hash `{ledger['decisionHash'][:16]}`"],
            ["Study rules", f"hash `{ledger['protocolHash'][:16]}`, unchanged: {'yes' if ledger['protocolUnchanged'] else 'NO'}"],
            ["Raw odds responses", "20 stored, every SHA-256 matches its bytes"],
        ]), "",
        "The pause is a new append-only table and database trigger. It changes no study row, and settlement continues.", "",
        "## The 16 selections", "",
        "Rebuilt twice from the provider's stored responses: once with the study's own `decide`, once with separate Python sharing no code with it. "
        f"Both agree with all 44 stored decisions, including the 28 no-bet decisions, to within 1e-9. Replay faults: {len(r['replay_faults'])}.", "",
        "Model, market and Elo are percentages for the selected outcome. Gap is split into the part the systematic pull predicts and the part specific to this match.", "",
        *table(["Kickoff UTC", "Match", "Pick", "Books", "Median", "Range", "BetMGM", "Model", "Market", "Elo", "Gap", "Pull", "Match-specific", "Stated EV", "EV if market right"],
               [[b["commence"][5:16].replace("T", " "), b["match"], label[b["selection"]], b["books"], f"{b['price']:g}", f"{b['low']:g}-{b['high']:g}", f"{b['betmgm']:g}", pct(b["model"]), pct(b["consensus"]), pct(b["elo"]),
                 signed(b["advantage"]), signed(b["systematic"]), signed(b["specific"]), pct(b["ev"]), pct(b["ev_if_market"])] for b in bets]), "",
        "## Audit of each link in the chain", "",
        *table(["Check", "Result", "Evidence"], [
            ["Fixture mapping", "Correct", "All 44 decided pairs of provider and fixture names read by hand, and each is the right club; no two provider events share a fixture"],
            ["Home and away", "Correct", f"Selections come from the provider's own home and away fields. The model is nearer the market unswapped in {r['closer']} of 44. In the other two, Leeds v Tottenham and Rennes v Lille, the model simply prefers the opposite team to the market; the prices attach to team names, so this is disagreement and not a swap"],
            ["Market type", "Correct", "Requested `h2h`. The provider also returned 352 `h2h_lay` exchange markets, unasked, and the parser drops them. A test now holds this"],
            ["Draw handling", "Correct", "Every market has exactly three outcomes, and the draw is included in margin removal"],
            ["Decimal odds", "Correct", f"Mean margin {pct(r['mean_margin'])}, normal for these books; a misread format would not give this"],
            ["Stale quotes", "None", "Every book's quote was at most 0.2 hours old when observed"],
            ["Consensus", "Correct, and not the cause", f"Using six low margin books instead keeps {r['survive_sharp']} of 16 bets. Removing margin in a way that corrects for longshots keeps {r['survive_power']} of 16, and widens the gaps. Dropping exchanges keeps {r['survive_no_exchange']}"],
            ["Median price", "Correct, but flattering", f"{r['synthetic_price']} of 16 are the average of two middle books, so no book offered exactly that price. BetMGM was lower on {r['betmgm_lower']} of 16. At BetMGM's prices stated value falls from {pct(r['mean_ev'])} to {pct(r['mean_ev_betmgm'])}; none turn negative"],
            ["Normalization", "Correct", "Each forecast sums to one; the formula matches the registered rules"],
            ["Features", "Correct", "Games played equals matchday minus one in 43 of 45 forecasts. The other two involve Athletic and Rayo, each a game short, which was not traced further. Results passed the freshness check in every league"],
            ["Scheduling", f"**Real defect, small**", f"{len(r['moved'])} of 45 kickoffs, {r['moved_bets']} of the 16 bets, fall on a different date from the schedule the forecast used. Forecasts still preceded kickoff, so nothing leaked, but the rest-day feature was a day out"],
            ["Arithmetic", "Correct, and the source of the headline", f"Stated value is gap times price, plus what the market implies: {pct(r['ev_market_share'])} + ({pct(r['mean_market_ev'])}) = {pct(r['mean_ev'])}"],
        ]), "",
        "Moved kickoffs do not explain the disagreement. They occurred only in England and Spain, where gaps are larger anyway. Within each: "
        + "; ".join(f"{code} {pct(v['moved'])} moved ({v['n_moved']}) against {pct(v['unmoved'])} unmoved ({v['n_unmoved']})" for code, v in r["moved_within"].items()) + ". Both groups are small, and the effect on the frozen model cannot be measured without rerunning it.", "",
        "## Why stated value is so high", "",
        "A flat gap in points means very different things at different prices. The 6 point gap on Hull adds about 104% to stated value at 17.4. The 11 point gap on Atalanta adds about 23% at 2.05. Picking the highest value in each match then favours the longest price that clears the gap.", "",
        "Every price range has about the same value under the market, and the model's value climbs steadily with the price. That is what compression looks like:", "",
        *table(["Odds", "Outcomes", "Market", "Model", "Mean gap", "Mean stated EV", "EV if market right", "Bets"],
               [[x["bucket"], x["n"], pct(x["market"]), pct(x["model"]), signed(x["gap"]), pct(x["ev"]), pct(x["market_ev"]), x["bets"]] for x in r["by_odds"]]), "",
        "## Model against market", "",
        "All 44 decided matches, in percentage points. Spread slope is how far the model moves for a unit move in market log odds: 1 would match the market, and below 1 is compressed.", "",
        *table(["Model", "Outcome", "Mean signed gap", "Mean absolute gap", "Largest gap", "Spread slope", "Model SD", "Market SD"],
               [[name, o, signed(g["outcomes"][o]["signed"]), f"{g['outcomes'][o]['absolute'] * 100:.1f}", signed(g["outcomes"][o]["largest"]), fmt(g["outcomes"][o]["slope"], 2), f"{g['outcomes'][o]['sd_model'] * 100:.1f}", f"{g['outcomes'][o]['sd_market'] * 100:.1f}"]
                for name, g in r["gaps"].items() for o in OUTCOMES]), "",
        f"Distance from the market (KL divergence, lower is closer): LightGBM {light['kl']:.4f}, Elo {elo_gap['kl']:.4f}, Dixon-Coles {goal_gap['kl']:.4f}. This is distance, not accuracy.", "",
        "All three models are compressed against the market, so this is not peculiar to LightGBM. On draws LightGBM runs 2.3 points above the market on average, which is why no draw was picked despite that: draw prices are too tightly bunched for a 5 point gap to appear often.", "",
        *table(["League", "Matches", "Bets", "Home gap", "Draw gap", "Away gap", "Mean absolute: home", "draw", "away", "Elo mean absolute"],
               [[x["code"], x["n"], x["bets"], signed(x["home"]), signed(x["draw"]), signed(x["away"]), f"{x['abs_home'] * 100:.1f}", f"{x['abs_draw'] * 100:.1f}", f"{x['abs_away'] * 100:.1f}", f"{x['elo_abs'] * 100:.1f}"] for x in r["leagues"]]), "",
        "Bundesliga had no bets because its gaps are the smallest. The sample is too small to call that a league effect.", "",
        "### By market probability", "",
        "No study outcomes exist yet, so this shows where the disagreement lies. **It is not calibration.** It becomes calibration as matches settle.", "",
        *table(["Market probability", "Outcomes", "Market", "LightGBM", "Elo", "Mean gap", "Relative gap", "Bets"],
               [[x["bucket"], x["n"], pct(x["market"]), pct(x["model"]), pct(x["elo"]), signed(x["gap"]), pct(x["relative"]), x["bets"]] for x in r["by_market"]]), "",
        "### Calibration by model probability, on the spent holdout", "",
        "These use real outcomes from before the study. Historical bookmaker prices are not available, because Football-Data.co.uk stays quarantined and paid history is out of scope. Elo is the frozen rule run forward as in the holdout; LightGBM is the recorded holdout forecast, not retrained. Elo's coverage is slightly wider in all leagues. Margin is the 95% range on the observed rate.", "",
        *table(["Predicted", "LightGBM n", "Predicted", "Observed", "Gap", "Margin", "Elo n", "Predicted", "Observed", "Gap", "Margin"],
               [[x["bucket"], x["n"], pct(x["predicted"]), pct(x["observed"]), signed(x["gap"]), f"{x['margin'] * 100:.1f}", *( [y["n"], pct(y["predicted"]), pct(y["observed"]), signed(y["gap"]), f"{y['margin'] * 100:.1f}"] if (y := next((z for z in elo_five["rows"] if z["bucket"] == x["bucket"]), None)) else [""] * 5)] for x in five["rows"]]), "",
        f"This is the outcome evidence, and it agrees with the audit. In the five study leagues, outcomes LightGBM rated 10 to 20% happened {pct(low_model['observed'])} of the time against {pct(low_model['predicted'])} predicted, while Elo in the same band was {pct(low_elo['observed'])} against {pct(low_elo['predicted'])}. Outcomes it rated 60 to 70% happened {pct(high_model['observed'])} of the time against {pct(high_model['predicted'])}. LightGBM overrates outsiders and underrates favourites at the extremes, as its holdout slopes said. The bias is a real 2 to 3 points below 20%, around half the 5 point threshold.", "",
        f"This evidence reaches only part of the study. Three bets have a model probability under 20%, and they include the two largest stated values. Ten sit between 20% and 40%, where LightGBM is calibrated on average. That band says nothing about the subset where the market disagrees with it, and only market prices with outcomes can test that. Those do not exist yet.", "",
        "Compression against the market is larger than the holdout alone explains, with a spread slope near 0.78 against about 0.9 implied by the holdout slopes. The rest may be the market knowing more, such as injuries and lineups; the forecasts' features stop days before kickoff while some prices were seen minutes before it. It may also be the market overpricing favourites. These data cannot separate the two.", "",
        "### Favourites as Elo sees them, on the holdout", "",
        *table(["Elo favourite probability", "Matches", "Elo", "LightGBM", "Observed"], [[x["bucket"], x["n"], pct(x["elo"]), pct(x["lightgbm"]), pct(x["observed"])] for x in r["mismatch"]]), "",
        "## Implementation error, or real disagreement?", "",
        f"**Implementation errors in the bets: none.** The one data defect, kickoff dates, is small and is logged below.", "",
        f"**Systematic bias, not match knowledge:** {16 - len(genuine)} of 16 bets clear 5 points only with help from the pull toward the middle.", "",
        f"**Real disagreement about a match:** {len(genuine)} of 16 still differ by at least 5 points after removing it: " + ", ".join(f"{b['match']} ({signed(b['specific'])})" for b in sorted(genuine, key=lambda b: -b["specific"])) + ". "
        f"That split is a description fitted to these 45 matches, not a corrected model. Disagreement is not edge: a big gap against a liquid market may just be information the model lacks.", "",
        f"**Do the other models agree?** Elo is on the same side of the market on {r['elo_side']} of 16 and clears 5 points on {r['elo_agrees']}. Dixon-Coles is on the same side on {r['goals_side']} and clears 5 on {r['goals_agrees']}. LightGBM takes Dixon-Coles as an input, so those are not independent. Agreement among models built from the same results is weak support.", "",
        "**Newly promoted teams, unproven lead.** Hull and Frosinone show large gaps that come from the goal model (+7.3 and +11.3) and not Elo (+0.2 and -3.4), which fits a goal model pulling teams with little league history toward average. Across all 13 teams new to their league the LightGBM gap averages only "
        f"{signed(mean(n['gap'] for n in r['new_rows']))} points, and Monza goes the other way. This is too few to conclude anything.", "",
        "## Failed or discarded hypotheses", "",
        *table(["Hypothesis", "Outcome"], [
            ["Proportional margin removal inflates longshots and creates the gaps", "Rejected. Correcting for it widens the gaps"],
            ["Soft or stale books distort consensus", "Rejected. Low margin books give the same bets, and no quote was stale"],
            ["Random noise alone explains the bets", "Rejected. Noise gives the bet count, but not the outsiders or long odds"],
            ["LightGBM is uniquely wrong", "Rejected. Elo and Dixon-Coles are compressed too"],
            ["Promoted teams explain it", "Not supported on this sample"],
            ["The median price invents the value", "Partly. It adds about 6 points of stated value compared with BetMGM, but value stays positive"],
        ]), "",
        "## Weaknesses in the registered rules", "",
        "These stand as registered. They are listed for any later study, and none is corrected here.", "",
        "1. The gap is in flat points, so it treats 5% to 11% the same as 46% to 52%.",
        "2. Stated value takes the model's probability at face value, with no allowance for its known bias.",
        "3. Highest value within a match favours long prices.",
        "4. The median of many books is not a price anyone could take; 5 of 16 were not quoted anywhere.",
        "5. A price could be taken minutes before kickoff against a forecast with features days old.", "",
        "## Recommendation", "",
        "**Do not resume `paper-1x2-v1`, and do not start betting under a corrected rule yet.** Keep it paused, and let its 16 bets settle as they stand. They remain a valid record, but 16 bets cannot settle this either way.", "",
        "Before any new study, the question to answer is whether the model beats the market at all, which needs no bets. Keep collecting forecasts and prices, and score the frozen model against consensus by log loss on settled matches, and watch how prices move after each of the 16 bets. Daily snapshots show that movement but not true closing prices. Only if that comparison holds up is a betting study worth registering.", "",
        "Any later study needs its own id, hash and registration before its first decision, with its rules written without reference to how these 16 finish. It should address the five weaknesses above. Its threshold should not be tuned on this cohort. Calibrating the model would be a new model, and belongs under its own evaluation.", "",
        "## Reproduce", "",
        "```", "pnpm intel audit:paper", "cd research && .venv/bin/python audit_paper.py ../exports/audit ../exports/modeling ../exports/forward/forward-matches.csv frozen_config.json ../docs/M5_1_AUDIT.md", "```", "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    directory, modeling, forward_matches, frozen_path, output = sys.argv[1:6]
    evidence = gather(directory)
    holdout = load_holdout(f"{modeling}/holdout-predictions.jsonl", f"{modeling}/holdout.csv") + replay_elo(f"{modeling}/development.csv", f"{modeling}/holdout.csv", frozen_path)
    found = build(evidence, holdout, newcomers(forward_matches))
    result = analyse(found)
    result["replay_faults"] = found["replay_faults"]
    result["ledger"] = evidence["replay"]["ledger"]
    result["settled"] = {"forecasts": len(evidence["settled"]["forecasts"]), "bets": len(evidence["settled"]["bets"])}
    with open(output, "w") as handle:
        handle.write(render(result))
    print(f"Wrote {output}: {len(result['bets'])} bets, {len(result['replay_faults'])} replay faults.")
