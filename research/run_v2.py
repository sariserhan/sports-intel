"""Model v2 candidates against the frozen m3-1 LightGBM, on data before the holdout only.

The rule was written before any v2 result was seen:
  * The goal model, Elo and LightGBM hyperparameters stay as m3-1 froze them, so each
    change is measured alone.
  * Candidates: m3-1 as frozen, plus league-table features, plus walk-forward
    recalibration, and both together.
  * The candidate with the lowest 1x2 log loss on the tuning period is chosen.
  * It replaces m3-1 only if its paired difference against m3-1 on the validation
    period, which tuning never saw, has a 95% interval entirely below zero.
  * Otherwise v2 is not adopted, and the result is reported as it is.

Writes results/v2-development.json.
"""
from __future__ import annotations

import json
import sys
import time

import numpy as np
import pandas as pd

from sportsintel import calibrate, data, elo, evaluate, goals, metrics, standings, walkforward as wf

FIRST_PREDICTION = "2012-07-01"
GBM_FIRST_REFIT = "2015-07-01"
TUNE_FROM, TUNE_UNTIL = "2016-07-01", "2022-07-01"
VALIDATE_FROM, VALIDATE_UNTIL = "2022-07-01", data.HOLDOUT_FROM
COLUMNS = ["p_home", "p_draw", "p_away"]


def in_period(frame: pd.DataFrame, start: str, until: str) -> pd.DataFrame:
    return frame[(frame["date"] >= pd.Timestamp(start)) & (frame["date"] < pd.Timestamp(until))]


def score(prediction: pd.DataFrame, truth: pd.DataFrame) -> dict:
    shared = truth.index.intersection(prediction.dropna(subset=COLUMNS).index)
    loss = evaluate.losses(prediction.loc[shared], truth.loc[shared], "1x2")
    slopes = {name: metrics.calibration(prediction.loc[shared, f"p_{name}"].to_numpy(), (truth.loc[shared, "outcome"].to_numpy() == index).astype(int))["slope"]
              for index, name in enumerate(["home", "draw", "away"])}
    return {"matches": int(len(shared)), "log_loss": round(float(loss["log_loss"].mean()), 5), "brier": round(float(loss["brier"].mean()), 5), "slopes": slopes}


def favourites(prediction: pd.DataFrame, truth: pd.DataFrame, ratings: pd.DataFrame) -> dict:
    """Clear mismatches by Elo, the Liverpool-at-Palace kind: how much each candidate gives the stronger side."""
    gap = (ratings["elo_home"] - ratings["elo_away"]).reindex(truth.index)
    out = {}
    for label, rows in (("home much stronger", gap > 150), ("away much stronger", gap < -150)):
        part = truth[rows.fillna(False)]
        shared = part.index.intersection(prediction.dropna(subset=COLUMNS).index)
        side = "p_home" if label.startswith("home") else "p_away"
        won = (part.loc[shared, "outcome"] == (0 if label.startswith("home") else 2)).mean()
        out[label] = {"matches": int(len(shared)), "stated": round(float(prediction.loc[shared, side].mean()), 4), "happened": round(float(won), 4)}
    return out


def main(path: str, config_path: str, output: str) -> None:
    started = time.time()
    frame = data.load(path)
    data.assert_no_holdout(frame)
    frozen = json.load(open(config_path))["configs"]
    first, last = data.day_of(FIRST_PREDICTION), data.day_of(data.HOLDOUT_FROM)
    tune, validate = in_period(frame, TUNE_FROM, TUNE_UNTIL), in_period(frame, VALIDATE_FROM, VALIDATE_UNTIL)

    rates = wf.goal_rates(frame, goals.GoalConfig(**frozen["goal"]), first, last)
    _elo, ratings = wf.elo_probabilities(frame, elo.EloConfig(**frozen["elo"]), first, last)
    table = wf.gbm_table(frame, rates, ratings).join(standings.league_table(frame))
    gbm_config = wf.GbmConfig(**frozen["gbm"])
    gbm_first = data.day_of(GBM_FIRST_REFIT)

    candidates: dict[str, pd.DataFrame] = {}
    candidates["m3-1"] = wf.gbm_probabilities(frame, table, gbm_config, gbm_first, last)
    candidates["standings"] = wf.gbm_probabilities(frame, table, gbm_config, gbm_first, last, features=[*wf.GBM_FEATURES, *standings.COLUMNS])
    candidates["m3-1 recalibrated"] = calibrate.recalibrate(frame, candidates["m3-1"], gbm_first, last)
    candidates["standings recalibrated"] = calibrate.recalibrate(frame, candidates["standings"], gbm_first, last)
    print("fitted", round(time.time() - started), flush=True)

    # Every candidate is scored on the same rows: those the recalibration could correct.
    common = candidates["m3-1 recalibrated"].index[
        (candidates["m3-1 recalibrated"][COLUMNS] != candidates["m3-1"][COLUMNS]).any(axis=1).to_numpy()]
    log: dict = {"periods": {"tune": [TUNE_FROM, TUNE_UNTIL], "validate": [VALIDATE_FROM, VALIDATE_UNTIL]}, "candidates": {}}
    for name, prediction in candidates.items():
        rows = prediction.loc[prediction.index.intersection(common)]
        log["candidates"][name] = {"tune": score(rows, tune), "validate": score(rows, validate), "mismatches": favourites(rows, validate, ratings)}
        print(name, log["candidates"][name]["tune"]["log_loss"], log["candidates"][name]["validate"], flush=True)

    chosen = min(candidates, key=lambda name: log["candidates"][name]["tune"]["log_loss"])
    rows = lambda name: candidates[name].loc[candidates[name].index.intersection(common)]
    interval = evaluate.compare(rows(chosen), rows("m3-1"), validate, "1x2") if chosen != "m3-1" else None
    log["chosen_on_tuning"] = chosen
    log["validation_vs_m3_1"] = interval
    log["adopted"] = bool(interval and interval["high"] < 0)
    log["by_league_validation"] = {
        code: {name: round(float(evaluate.losses(rows(name).loc[part.index.intersection(common)], part.loc[part.index.intersection(common)], "1x2")["log_loss"].mean()), 5)
               for name in candidates}
        for code, part in validate.groupby("code") if len(part.index.intersection(common)) >= 150
    }
    log["seconds"] = round(time.time() - started)
    with open(output, "w") as handle:
        json.dump(log, handle, indent=1)
    print(json.dumps({"chosen": chosen, "vs_m3_1": interval, "adopted": log["adopted"]}, indent=1), log["seconds"], flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3])
