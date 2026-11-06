"""Selects models on data before the holdout. Writes results/development.json.

The selection rule was fixed before any result was seen:
  * Hyperparameters: lowest log loss on the tuning period.
  * Model per market: lowest log loss on the validation period, which tuning never saw.
  * An ensemble is eligible only if its 95% interval against the best single model
    lies entirely below zero.
"""
from __future__ import annotations

import itertools
import json
import sys
import time
from dataclasses import asdict

import numpy as np
import pandas as pd

from sportsintel import data, elo, evaluate, goals, walkforward as wf

FIRST_PREDICTION = "2012-07-01"
TUNE_FROM, TUNE_UNTIL = "2016-07-01", "2022-07-01"
VALIDATE_FROM, VALIDATE_UNTIL = "2022-07-01", data.HOLDOUT_FROM

GOAL_GRID = [dict(decay_per_day=d, ridge=r) for d, r in itertools.product([0.001, 0.002, 0.003, 0.005], [1.0, 3.0, 10.0, 30.0])]
ELO_GRID = [dict(k=k, season_regression=s, use_margin=m) for k, s, m in itertools.product([15.0, 20.0, 30.0], [0.15, 0.25, 0.4], [True, False])]
GBM_GRID = [dict(num_leaves=n, rounds=r) for n, r in itertools.product([5, 7, 15], [100, 200, 400])]
ENSEMBLE_WEIGHTS = [0.25, 0.5, 0.75]


def in_period(frame, start, until):
    return frame[(frame["date"] >= pd.Timestamp(start)) & (frame["date"] < pd.Timestamp(until))]


def mean_loss(prediction, truth, market):
    columns = evaluate.MARKETS[market][0]
    shared = truth.index.intersection(prediction.dropna(subset=columns).index)
    return float(evaluate.losses(prediction.loc[shared], truth.loc[shared], market)["log_loss"].mean()), len(shared)


def main(path: str, output: str) -> None:
    started = time.time()
    frame = data.load(path)
    data.assert_no_holdout(frame)
    first, last = data.day_of(FIRST_PREDICTION), data.day_of(data.HOLDOUT_FROM)
    tune, validate = in_period(frame, TUNE_FROM, TUNE_UNTIL), in_period(frame, VALIDATE_FROM, VALIDATE_UNTIL)
    log: dict = {"periods": {"tune": [TUNE_FROM, TUNE_UNTIL, len(tune)], "validate": [VALIDATE_FROM, VALIDATE_UNTIL, len(validate)]}, "experiments": []}

    goal_trials = []
    for parameters in GOAL_GRID:
        config = goals.GoalConfig(**parameters)
        rates = wf.goal_rates(frame, config, first, last)
        loss, n = mean_loss(wf.goal_probabilities(rates, True), tune, "1x2")
        goal_trials.append({**parameters, "tune_log_loss": round(loss, 5), "matches": n})
        print("goal", parameters, round(loss, 5), n, flush=True)
    best_goal = min(goal_trials, key=lambda trial: trial["tune_log_loss"])
    goal_config = goals.GoalConfig(decay_per_day=best_goal["decay_per_day"], ridge=best_goal["ridge"])
    rates = wf.goal_rates(frame, goal_config, first, last)
    log["experiments"].append({"name": "goal hyperparameters", "trials": goal_trials, "chosen": asdict(goal_config)})

    elo_trials = []
    for parameters in ELO_GRID:
        config = elo.EloConfig(**parameters)
        probabilities, _ = wf.elo_probabilities(frame, config, first, last)
        loss, n = mean_loss(probabilities, tune, "1x2")
        elo_trials.append({**parameters, "tune_log_loss": round(loss, 5), "matches": n})
    best_elo = min(elo_trials, key=lambda trial: trial["tune_log_loss"])
    elo_config = elo.EloConfig(k=best_elo["k"], season_regression=best_elo["season_regression"], use_margin=best_elo["use_margin"])
    elo_probabilities, ratings = wf.elo_probabilities(frame, elo_config, first, last)
    log["experiments"].append({"name": "elo hyperparameters", "trials": elo_trials, "chosen": asdict(elo_config)})
    print("elo", best_elo, flush=True)

    models = {
        "base": wf.base_rates(frame, first, last),
        "elo": elo_probabilities,
        "poisson": wf.goal_probabilities(rates, False),
        "dixon_coles": wf.goal_probabilities(rates, True),
    }

    table = wf.gbm_table(frame, rates, ratings)
    gbm_start = data.day_of("2015-07-01")
    gbm_trials, gbm_runs = [], {}
    for parameters in GBM_GRID:
        config = wf.GbmConfig(**parameters)
        gbm = wf.gbm_probabilities(frame, table, config, gbm_start, last)
        scores = {market: round(mean_loss(gbm, tune, market)[0], 5) for market in evaluate.MARKETS}
        gbm_trials.append({**parameters, **scores, "total": round(sum(scores.values()), 5)})
        gbm_runs[(parameters["num_leaves"], parameters["rounds"])] = gbm
        print("gbm", parameters, scores, flush=True)
    best_gbm = min(gbm_trials, key=lambda trial: trial["total"])
    gbm_config = wf.GbmConfig(num_leaves=best_gbm["num_leaves"], rounds=best_gbm["rounds"])
    models["lightgbm"] = gbm_runs[(best_gbm["num_leaves"], best_gbm["rounds"])]
    log["experiments"].append({"name": "lightgbm hyperparameters", "trials": gbm_trials, "chosen": asdict(gbm_config)})

    # Ensemble of Dixon-Coles and LightGBM, weights chosen per market on tuning data.
    shared = models["dixon_coles"].index.intersection(models["lightgbm"].index)
    ensemble = pd.DataFrame(index=shared, columns=wf.PROBABILITY_COLUMNS, dtype=float)
    weights = {}
    for market, (columns, _target) in evaluate.MARKETS.items():
        def combined(weight):
            left, right = models["lightgbm"].loc[shared, columns].to_numpy(), models["dixon_coles"].loc[shared, columns].to_numpy()
            if len(columns) == 1:
                left, right = np.column_stack((left, 1 - left)), np.column_stack((right, 1 - right))
                return wf.pool(left, right, weight)[:, :1]
            return wf.pool(left, right, weight)
        scored = {weight: mean_loss(pd.DataFrame(combined(weight), columns=columns, index=shared), tune, market)[0] for weight in ENSEMBLE_WEIGHTS}
        weights[market] = min(scored, key=scored.get)
        ensemble[columns] = combined(weights[market])
    models["ensemble"] = ensemble
    log["experiments"].append({"name": "ensemble weight on lightgbm", "chosen": weights})

    report = evaluate.summarize(models, validate)
    selection = {}
    for market, section in report.items():
        singles = {name: row["log_loss"] for name, row in section["models"].items() if name not in ("base", "ensemble")}
        best = min(singles, key=singles.get)
        interval = evaluate.compare(models["ensemble"], models[best], validate, market)
        chosen = "ensemble" if interval["high"] < 0 else best
        selection[market] = {"chosen": chosen, "best_single": best, "ensemble_vs_best_single": interval,
                             "best_vs_base": section["models"][chosen].get("vs_base")}
    log["validation"] = report
    log["selection"] = selection
    log["goal_quality"] = {
        name: evaluate.goal_quality(rates.loc[rates.index.intersection(validate.index)], validate.loc[rates.index.intersection(validate.index)], use_rho)
        for name, use_rho in (("poisson", False), ("dixon_coles", True))
    }
    log["configs"] = {"goal": asdict(goal_config), "elo": asdict(elo_config), "gbm": asdict(gbm_config), "ensemble_weights": weights}
    log["seconds"] = round(time.time() - started)
    with open(output, "w") as handle:
        json.dump(log, handle, indent=1)
    print(json.dumps(selection, indent=1), log["seconds"], flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
