"""Runs `market-info-v1` from `pnpm intel benchmark:export`, one registered step at a time.

`fit` freezes weights once enough matches have settled, and `score` tests them once.
Each refuses to run early, so nothing here can be looked at before its time.
"""
from __future__ import annotations

import json
import sys

import numpy as np
import pandas as pd

from sportsintel import blend

OUTCOMES = {"home": 0, "draw": 1, "away": 2}


class NotYet(Exception):
    pass


def eligible(frame: pd.DataFrame) -> pd.DataFrame:
    """Settled matches outside the first cohort, oldest first."""
    rows = frame[(frame["first_cohort"] == 0) & frame["outcome"].isin(OUTCOMES)].copy()
    rows["kickoff"] = pd.to_datetime(rows["kickoff"], utc=True)
    return rows.sort_values(["kickoff", "key"]).reset_index(drop=True)


def arrays(rows: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    market = rows[["market_home", "market_draw", "market_away"]].to_numpy(dtype=float)
    model = rows[["lightgbm_home", "lightgbm_draw", "lightgbm_away"]].to_numpy(dtype=float)
    return market, model, rows["outcome"].map(OUTCOMES).to_numpy(dtype=int)


def fit_step(frame: pd.DataFrame, protocol: dict, freeze: dict | None) -> dict:
    if freeze:
        raise NotYet("The weights are already frozen, and they stay frozen.")
    split = protocol["split"]
    needed = split["fitMatches"] + split["validationMatches"]
    rows = eligible(frame)
    if len(rows) < needed:
        raise NotYet(f"{len(rows)} of {needed} matches have settled.")
    used = rows.iloc[:needed]
    market, model, outcome = arrays(used)
    chosen = blend.choose(market, model, outcome, split["fitMatches"], protocol["combination"]["lambdaCandidates"])
    return {**chosen, "fit_matches": split["fitMatches"], "validation_matches": split["validationMatches"], "last_kickoff": used["kickoff"].iloc[-1].isoformat()}


def score_step(frame: pd.DataFrame, protocol: dict, freeze: dict | None) -> dict:
    if not freeze:
        raise NotYet("Nothing is frozen, so there is nothing to test.")
    wanted = protocol["split"]["testMatches"]
    rows = eligible(frame)
    rows = rows[rows["kickoff"] > pd.Timestamp(freeze["frozen_at"])]
    if len(rows) < wanted:
        raise NotYet(f"{len(rows)} of {wanted} test matches have settled.")
    rows = rows.iloc[:wanted]
    market, model, outcome = arrays(rows)
    config = freeze["config"]
    combined = blend.combine(market, model, (config["a"], config["b"]))
    base = blend.log_losses(market, outcome)
    weeks = rows["week"].to_numpy()
    primary = blend.log_losses(combined, outcome) - base
    alone = blend.log_losses(model, outcome) - base
    low, high = blend.week_interval(primary, weeks)
    alone_low, alone_high = blend.week_interval(alone, weeks)
    return {
        "matches": len(rows), "combined_minus_market": float(primary.mean()), "low": low, "high": high, "improvement_established": bool(high < -1e-9),
        "model_minus_market": float(alone.mean()), "model_low": alone_low, "model_high": alone_high,
    }


if __name__ == "__main__":
    step, directory = sys.argv[1:3]
    matches = pd.read_csv(f"{directory}/market-info.csv", dtype={"outcome": str})
    with open(f"{directory}/market-info.json") as handle:
        context = json.load(handle)
    try:
        result = {"fit": fit_step, "score": score_step}[step](matches, context["protocol"], context["freeze"])
    except NotYet as reason:
        print(f"Not yet: {reason}")
        sys.exit(0)
    with open(f"{directory}/market-info-{step}.json", "w") as handle:
        json.dump(result, handle, indent=1)
    print(json.dumps(result, indent=1))
