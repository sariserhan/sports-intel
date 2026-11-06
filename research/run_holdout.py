"""Scores the frozen models on the sealed holdout, once.

Models walk forward through the holdout exactly as in development: they keep
learning from results as those become available, and nothing is retuned.
"""
from __future__ import annotations

import hashlib
import json
import sys

import numpy as np
import pandas as pd

from sportsintel import data, elo, evaluate, goals, walkforward as wf


def main(development: str, holdout: str, frozen_path: str, output: str, predictions: str) -> None:
    with open(frozen_path) as handle:
        text = handle.read().strip()
    frozen = json.loads(text)
    config_hash = hashlib.sha256(text.encode()).hexdigest()

    past = data.load(development)
    future = data.load(holdout)
    frame = data.prepare(pd.concat([pd.read_csv(development, dtype={"season": str, "round": str, "stage": str, "time": str}),
                                    pd.read_csv(holdout, dtype={"season": str, "round": str, "stage": str, "time": str})], ignore_index=True))
    first = data.day_of(frozen["first_prediction"])
    last = int(frame["day"].max()) + 1
    target = frame[frame["date"] >= pd.Timestamp(data.HOLDOUT_FROM)]

    goal_config = goals.GoalConfig(**frozen["configs"]["goal"])
    elo_config = elo.EloConfig(**frozen["configs"]["elo"])
    gbm_config = wf.GbmConfig(**frozen["configs"]["gbm"])
    weights = frozen["configs"]["ensemble_weights"]

    rates = wf.goal_rates(frame, goal_config, first, last)
    elo_probabilities, ratings = wf.elo_probabilities(frame, elo_config, first, last)
    models = {
        "base": wf.base_rates(frame, first, last),
        "elo": elo_probabilities,
        "poisson": wf.goal_probabilities(rates, False),
        "dixon_coles": wf.goal_probabilities(rates, True),
    }
    table = wf.gbm_table(frame, rates, ratings)
    models["lightgbm"] = wf.gbm_probabilities(frame, table, gbm_config, data.day_of(frozen["gbm_first_refit"]), last)

    shared = models["dixon_coles"].index.intersection(models["lightgbm"].index)
    ensemble = pd.DataFrame(index=shared, columns=wf.PROBABILITY_COLUMNS, dtype=float)
    for market, (columns, _target) in evaluate.MARKETS.items():
        left, right = models["lightgbm"].loc[shared, columns].to_numpy(), models["dixon_coles"].loc[shared, columns].to_numpy()
        if len(columns) == 1:
            ensemble[columns] = wf.pool(np.column_stack((left, 1 - left)), np.column_stack((right, 1 - right)), weights[market])[:, :1]
        else:
            ensemble[columns] = wf.pool(left, right, weights[market])
    models["ensemble"] = ensemble

    report = evaluate.summarize(models, target)
    chosen = frozen["selection"]
    comparisons = {}
    for market in evaluate.MARKETS:
        pick = chosen[market]
        comparisons[market] = {"chosen": pick, "vs_base": evaluate.compare(models[pick], models["base"], target, market)}
        if "elo" in report[market]["models"] and market == "1x2" and pick != "elo":
            comparisons[market]["vs_elo"] = evaluate.compare(models[pick], models["elo"], target, market)
        if pick != "dixon_coles":
            comparisons[market]["vs_dixon_coles"] = evaluate.compare(models[pick], models["dixon_coles"], target, market)
    shared_rates = rates.index.intersection(target.index)
    result = {
        "config_hash": config_hash, "code_ref": frozen["code_ref"], "matches": int(len(target)), "selection": chosen, "comparisons": comparisons, "report": report,
        "goal_quality": {name: evaluate.goal_quality(rates.loc[shared_rates], target.loc[shared_rates], use_rho) for name, use_rho in (("poisson", False), ("dixon_coles", True))},
        "coverage": {name: int(frame_.index.intersection(target.index).size) for name, frame_ in models.items()},
    }
    with open(output, "w") as handle:
        json.dump(result, handle, indent=1)

    with open(predictions, "w") as handle:
        for market, (columns, _target) in evaluate.MARKETS.items():
            model = chosen[market]
            part = models[model].dropna(subset=columns)
            for index in part.index.intersection(target.index):
                row = frame.loc[index]
                week = int(row["day"]) - int(row["day"]) % wf.STEP_DAYS
                probabilities = dict(zip(["home", "draw", "away"], part.loc[index, columns])) if market == "1x2" else {"yes": float(part.loc[index, columns[0]]), "no": 1 - float(part.loc[index, columns[0]])}
                handle.write(json.dumps({"key": row["natural_key"], "model": model, "market": market, "date": row["date"].strftime("%Y-%m-%d"),
                                         "cutoff": (pd.Timestamp("2000-01-01") + pd.Timedelta(days=week) - pd.Timedelta(seconds=1)).isoformat() + "Z",
                                         "probabilities": {name: float(value) for name, value in probabilities.items()}}) + "\n")
    print(json.dumps({"matches": result["matches"], "comparisons": comparisons, "coverage": result["coverage"]}, indent=1))


if __name__ == "__main__":
    main(*sys.argv[1:6])
