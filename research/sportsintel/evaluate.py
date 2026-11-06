"""Common scoring, so development and holdout are measured identically."""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import metrics
from .markets import MAX_GOALS, score_grid

MARKETS = {
    "1x2": (["p_home", "p_draw", "p_away"], "outcome"),
    "over25": (["p_over25"], "over25"),
    "btts": (["p_btts"], "btts"),
}


def losses(prediction: pd.DataFrame, truth: pd.DataFrame, market: str) -> dict[str, np.ndarray]:
    columns, target = MARKETS[market]
    actual = truth[target].to_numpy()
    if market == "1x2":
        p = prediction[columns].to_numpy()
        return {"log_loss": metrics.log_loss_multi(p, actual), "brier": metrics.brier_multi(p, actual), "rps": metrics.rps(p, actual)}
    p = prediction[columns[0]].to_numpy()
    return {"log_loss": metrics.log_loss_binary(p, actual), "brier": metrics.brier_binary(p, actual)}


def calibration_for(prediction: pd.DataFrame, truth: pd.DataFrame, market: str) -> dict:
    if market == "1x2":
        return {name: metrics.calibration(prediction[f"p_{name}"].to_numpy(), (truth["outcome"].to_numpy() == index).astype(int))
                for index, name in enumerate(["home", "draw", "away"])}
    column, target = MARKETS[market][0][0], MARKETS[market][1]
    return {"yes": metrics.calibration(prediction[column].to_numpy(), truth[target].to_numpy())}


def goal_quality(rates: pd.DataFrame, truth: pd.DataFrame, use_rho: bool) -> dict:
    """How well the whole goal distribution fits, not only the markets cut from it."""
    home, away = rates["rate_home"].to_numpy(), rates["rate_away"].to_numpy()
    rho = rates["rho"].to_numpy() if use_rho else np.zeros(len(rates))
    goals_home, goals_away = truth["ft_home"].to_numpy(), truth["ft_away"].to_numpy()
    grids = np.zeros((len(rates), MAX_GOALS + 1, MAX_GOALS + 1))
    for value in np.unique(rho):
        where = rho == value
        grids[where] = score_grid(home[where], away[where], float(value))
    capped_home, capped_away = np.minimum(goals_home, MAX_GOALS), np.minimum(goals_away, MAX_GOALS)
    exact = grids[np.arange(len(rates)), capped_home, capped_away]
    expected_home = (grids.sum(axis=2) * np.arange(MAX_GOALS + 1)).sum(axis=1)
    expected_away = (grids.sum(axis=1) * np.arange(MAX_GOALS + 1)).sum(axis=1)
    total_index = np.arange(MAX_GOALS + 1)[:, None] + np.arange(MAX_GOALS + 1)[None, :]
    totals = {}
    for total in range(7):
        stated = (grids * (total_index == total)).sum(axis=(1, 2)).mean()
        totals[str(total)] = {"stated": round(float(stated), 4), "observed": round(float(((goals_home + goals_away) == total).mean()), 4)}
    draws00, draws11 = grids[:, 0, 0].mean(), grids[:, 1, 1].mean()
    return {
        "exact_score_log_loss": round(float(-np.log(np.clip(exact, 1e-12, 1)).mean()), 5),
        "mean_goals": {"predicted_home": round(float(expected_home.mean()), 4), "actual_home": round(float(goals_home.mean()), 4),
                       "predicted_away": round(float(expected_away.mean()), 4), "actual_away": round(float(goals_away.mean()), 4)},
        "rmse_goals": round(float(np.sqrt(np.mean((expected_home - goals_home) ** 2 + (expected_away - goals_away) ** 2) / 2)), 4),
        "score_0_0": {"stated": round(float(draws00), 4), "observed": round(float(((goals_home == 0) & (goals_away == 0)).mean()), 4)},
        "score_1_1": {"stated": round(float(draws11), 4), "observed": round(float(((goals_home == 1) & (goals_away == 1)).mean()), 4)},
        "total_goals": totals,
    }


def summarize(models: dict[str, pd.DataFrame], truth: pd.DataFrame, reference: str = "base") -> dict:
    """Scores models on the rows they all cover. Different rows are not comparable."""
    report: dict = {}
    for market in MARKETS:
        columns = MARKETS[market][0]
        eligible = {name: frame for name, frame in models.items() if all(column in frame.columns for column in columns)}
        shared = truth.index
        for frame in eligible.values():
            shared = shared.intersection(frame.dropna(subset=columns).index)
        subset = truth.loc[shared]
        clusters = subset["day"].to_numpy()
        table = {name: {key: value for key, value in losses(frame.loc[shared], subset, market).items()} for name, frame in eligible.items()}
        section: dict = {"matches": int(len(shared)), "models": {}}
        for name, scores in table.items():
            row = {key: round(float(value.mean()), 5) for key, value in scores.items()}
            if name != reference and reference in table:
                row["vs_base"] = metrics.paired_interval(scores["log_loss"], table[reference]["log_loss"], clusters)
            row["calibration"] = calibration_for(eligible[name].loc[shared], subset, market)
            section["models"][name] = row
        section["by_competition"] = _grouped(eligible, subset, market, "code")
        section["by_season"] = _grouped(eligible, subset, market, "season")
        report[market] = section
    return report


def _grouped(models: dict[str, pd.DataFrame], truth: pd.DataFrame, market: str, key: str) -> dict:
    out = {}
    for label, part in truth.groupby(key):
        out[str(label)] = {"matches": int(len(part)), **{name: round(float(losses(frame.loc[part.index], part, market)["log_loss"].mean()), 5) for name, frame in models.items()}}
    return out


def compare(left: pd.DataFrame, right: pd.DataFrame, truth: pd.DataFrame, market: str) -> dict:
    """Paired difference in log loss. Negative means left is better."""
    columns = MARKETS[market][0]
    shared = truth.index.intersection(left.dropna(subset=columns).index).intersection(right.dropna(subset=columns).index)
    subset = truth.loc[shared]
    return metrics.paired_interval(losses(left.loc[shared], subset, market)["log_loss"], losses(right.loc[shared], subset, market)["log_loss"], subset["day"].to_numpy())
