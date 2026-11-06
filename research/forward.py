"""Forecasts upcoming fixtures with the frozen models.

Upcoming rows join the frame with a result date that never arrives, so no result
of theirs can enter ratings, form, or training. Nothing is retuned: LightGBM keeps
its fixed refit dates, and the only new input is results already available.
"""
from __future__ import annotations

import json
import sys

import numpy as np
import pandas as pd

from sportsintel import data, elo, goals, walkforward as wf

NEVER = 10 ** 7


def load(path: str) -> pd.DataFrame:
    raw = pd.read_csv(path, dtype={"season": str, "round": str, "stage": str, "time": str})
    frame = data.prepare(raw)
    frame.loc[frame["is_future"] == 1, "available_day"] = NEVER
    return frame


def last_refit(first_refit: str, refit_days: int, day: int) -> int:
    start = data.day_of(first_refit)
    return start + (day - start) // refit_days * refit_days


def main(matches: str, frozen_path: str, output: str) -> None:
    with open(frozen_path) as handle:
        frozen = json.load(handle)
    frame = load(matches)
    future = frame[frame["is_future"] == 1]
    if future.empty:
        open(output, "w").close()
        print("No upcoming fixtures passed the gates.")
        return

    first = data.day_of(frozen["first_prediction"])
    last = int(frame["day"].max()) + 1
    goal_config = goals.GoalConfig(**frozen["configs"]["goal"])
    elo_config = elo.EloConfig(**frozen["configs"]["elo"])
    gbm_config = wf.GbmConfig(**frozen["configs"]["gbm"])

    rates = wf.goal_rates(frame, goal_config, first, last)
    elo_probabilities, ratings = wf.elo_probabilities(frame, elo_config, first, last)
    table = wf.gbm_table(frame, rates, ratings)
    refit = last_refit(frozen["gbm_first_refit"], gbm_config.refit_days, int(future["day"].min()))
    gbm = wf.gbm_probabilities(frame, table, gbm_config, refit, last)
    gbm = gbm[gbm.index.isin(future.index)]

    def stamp(day: int) -> str:
        return (pd.Timestamp("2000-01-01") + pd.Timedelta(days=day)).isoformat() + "Z"

    latest = int(frame.loc[frame["is_future"] == 0, "day"].max())
    written = 0
    with open(output, "w") as handle:
        for index, row in future.iterrows():
            features = {name: (None if pd.isna(table.at[index, name]) else round(float(table.at[index, name]), 5))
                        for name in wf.GBM_FEATURES if index in table.index}
            base = dict(key=row["natural_key"], code=row["code"], date=row["date"].strftime("%Y-%m-%d"), features=features)
            data_cutoff = stamp(latest + data.AVAILABILITY_DAYS)
            if index in gbm.index:
                part = gbm.loc[index]
                total = float(part[["p_home", "p_draw", "p_away"]].sum())
                markets = {"1x2": {"home": part["p_home"] / total, "draw": part["p_draw"] / total, "away": part["p_away"] / total},
                           "over25": {"yes": float(part["p_over25"]), "no": 1 - float(part["p_over25"])},
                           "btts": {"yes": float(part["p_btts"]), "no": 1 - float(part["p_btts"])}}
                for market, probabilities in markets.items():
                    handle.write(json.dumps({**base, "model": "lightgbm", "market": market, "training_cutoff": stamp(refit), "data_cutoff": data_cutoff,
                                             "probabilities": {name: float(value) for name, value in probabilities.items()}}) + "\n")
                    written += 1
            if index in elo_probabilities.index:
                part = elo_probabilities.loc[index]
                handle.write(json.dumps({**base, "model": "elo", "market": "1x2", "training_cutoff": data_cutoff, "data_cutoff": data_cutoff,
                                         "probabilities": {"home": float(part["p_home"]), "draw": float(part["p_draw"]), "away": float(part["p_away"])}}) + "\n")
                written += 1
    print(f"{written} predictions for {len(future)} fixtures.")


if __name__ == "__main__":
    main(*sys.argv[1:4])
