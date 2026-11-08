"""Walk-forward prediction. A match in a week sees only results available at that week's start."""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

from . import elo as elo_module
from . import goals as goal_module
from .data import CUPS
from .features import COLUMNS as FORM_COLUMNS, team_form
from .markets import markets, score_grid

STEP_DAYS = 7
BASE_LOOKBACK_DAYS = 1460
ELO_REFIT_DAYS = 28
PROBABILITY_COLUMNS = ["p_home", "p_draw", "p_away", "p_over25", "p_btts"]


def week_start(day: np.ndarray) -> np.ndarray:
    return day - (day % STEP_DAYS)


def _goal_competition(arguments) -> pd.DataFrame:
    frame, config, first_day, last_day = arguments
    rows = []
    fitted = None
    targets = frame[(frame["day"] >= first_day) & (frame["day"] < last_day)]
    for start, week in targets.groupby(week_start(targets["day"].to_numpy())):
        fitted = goal_module.fit(frame, int(start), config, fitted) or fitted
        if fitted is None:
            continue
        rate_home, rate_away = goal_module.predict_rates(fitted, week)
        rows.append(pd.DataFrame({"rate_home": rate_home, "rate_away": rate_away, "rho": fitted.rho,
                                  "new_home": [team not in fitted.teams for team in week["home_key"]],
                                  "new_away": [team not in fitted.teams for team in week["away_key"]],
                                  "cutoff_day": int(start)}, index=week.index))
    return pd.concat(rows) if rows else pd.DataFrame()


def goal_rates(frame: pd.DataFrame, config: goal_module.GoalConfig, first_day: int, last_day: int, workers: int = 16) -> pd.DataFrame:
    tasks = [(group, config, first_day, last_day) for code, group in frame.groupby("code") if code not in CUPS]
    if workers <= 1:
        parts = [_goal_competition(task) for task in tasks]
    else:
        with ProcessPoolExecutor(max_workers=workers) as pool:
            parts = list(pool.map(_goal_competition, tasks))
    parts = [part for part in parts if len(part)]
    return pd.concat(parts).sort_index() if parts else pd.DataFrame()


def goal_probabilities(rates: pd.DataFrame, use_rho: bool) -> pd.DataFrame:
    rows = []
    for rho, group in rates.groupby("rho" if use_rho else np.zeros(len(rates))):
        result = pd.DataFrame(markets(score_grid(group["rate_home"].to_numpy(), group["rate_away"].to_numpy(), float(rho))), index=group.index)
        rows.append(result)
    return pd.concat(rows).sort_index()


def base_rates(frame: pd.DataFrame, first_day: int, last_day: int, prior_weight: float = 30.0) -> pd.DataFrame:
    """Each competition's recent rates. The benchmark any model has to beat."""
    targets = frame[(frame["day"] >= first_day) & (frame["day"] < last_day)]
    rows = []
    for (code, start), week in targets.groupby(["code", week_start(targets["day"].to_numpy())]):
        known = frame[(frame["available_day"] <= start) & (frame["day"] >= start - BASE_LOOKBACK_DAYS)]
        prior = (float((known["outcome"] == 0).mean()), float((known["outcome"] == 1).mean()), float((known["outcome"] == 2).mean()),
                 float(known["over25"].mean()), float(known["btts"].mean())) if len(known) else (0.45, 0.25, 0.30, 0.5, 0.5)
        own = known[known["code"] == code]
        n = len(own)
        values = (((own["outcome"] == 0).sum() + prior_weight * prior[0]) / (n + prior_weight),
                  ((own["outcome"] == 1).sum() + prior_weight * prior[1]) / (n + prior_weight),
                  ((own["outcome"] == 2).sum() + prior_weight * prior[2]) / (n + prior_weight),
                  (own["over25"].sum() + prior_weight * prior[3]) / (n + prior_weight),
                  (own["btts"].sum() + prior_weight * prior[4]) / (n + prior_weight))
        rows.append(
            pd.DataFrame(np.tile(values, (len(week), 1)), columns=PROBABILITY_COLUMNS, index=week.index))
    return pd.concat(rows).sort_index()


def elo_probabilities(frame: pd.DataFrame, config: elo_module.EloConfig, first_day: int, last_day: int) -> pd.DataFrame:
    """Maps rating gaps to home, draw, away, learned per competition from past pre-match gaps."""
    ratings = elo_module.rate(frame, config)
    gap = (ratings["elo_home"] - ratings["elo_away"]).to_numpy() / 400.0
    day, available, outcome = frame["day"].to_numpy(), frame["available_day"].to_numpy(), frame["outcome"].to_numpy()
    codes = frame["code"].to_numpy()
    out = np.full((len(frame), 3), np.nan)
    selected = np.where((day >= first_day) & (day < last_day))[0]
    starts = day[selected] - (day[selected] % ELO_REFIT_DAYS)
    for start in np.unique(starts):
        here = selected[starts == start]
        recent = (available <= start) & (day >= start - BASE_LOOKBACK_DAYS)
        pooled = None
        for code in np.unique(codes[here]):
            rows = here[codes[here] == code]
            own = recent & (codes == code)
            if own.sum() >= 200 and len(np.unique(outcome[own])) == 3:
                model = LogisticRegression(C=10.0, max_iter=200).fit(gap[own, None], outcome[own])
            else:
                if pooled is None:
                    if recent.sum() < 200 or len(np.unique(outcome[recent])) < 3:
                        continue
                    pooled = LogisticRegression(C=10.0, max_iter=200).fit(gap[recent, None], outcome[recent])
                model = pooled
            out[rows] = model.predict_proba(gap[rows, None])
    result = pd.DataFrame(out, columns=["p_home", "p_draw", "p_away"], index=frame.index).iloc[selected].dropna()
    return result, ratings


@dataclass(frozen=True)
class GbmConfig:
    num_leaves: int = 7
    learning_rate: float = 0.03
    rounds: int = 200
    min_child_samples: int = 200
    refit_days: int = 182
    first_train_rows: int = 3000


GBM_FEATURES = ["dr", "rate_home", "rate_away", "dc_home", "dc_draw", "dc_away", "dc_over", "dc_btts", *FORM_COLUMNS, "new_home", "new_away", "code_id"]


def gbm_table(frame: pd.DataFrame, rates: pd.DataFrame, ratings: pd.DataFrame) -> pd.DataFrame:
    """Rows with out-of-sample inputs. Every input was itself predicted before the match."""
    probabilities = goal_probabilities(rates, True)
    table = pd.DataFrame(index=rates.index)
    table["dr"] = (ratings["elo_home"] - ratings["elo_away"]).reindex(table.index)
    table["rate_home"], table["rate_away"] = rates["rate_home"], rates["rate_away"]
    table["dc_home"], table["dc_draw"], table["dc_away"] = probabilities["p_home"], probabilities["p_draw"], probabilities["p_away"]
    table["dc_over"], table["dc_btts"] = probabilities["p_over25"], probabilities["p_btts"]
    table = table.join(team_form(frame).reindex(table.index))
    table["new_home"], table["new_away"] = rates["new_home"].astype(float), rates["new_away"].astype(float)
    codes = sorted(frame["code"].unique())
    table["code_id"] = frame.loc[table.index, "code"].map({code: index for index, code in enumerate(codes)}).astype(int)
    return table


def gbm_probabilities(frame: pd.DataFrame, table: pd.DataFrame, config: GbmConfig, first_day: int, last_day: int, seed: int = 7,
                      features: list[str] = GBM_FEATURES) -> pd.DataFrame:
    import lightgbm as lgb

    day = frame.loc[table.index, "day"].to_numpy()
    available = frame.loc[table.index, "available_day"].to_numpy()
    out = pd.DataFrame(index=table.index, columns=["p_home", "p_draw", "p_away", "p_over25", "p_btts"], dtype=float)
    common = dict(num_leaves=config.num_leaves, learning_rate=config.learning_rate, min_child_samples=config.min_child_samples, feature_fraction=0.8,
                  bagging_fraction=0.8, bagging_freq=1, verbosity=-1, seed=seed, deterministic=True, force_row_wise=True, num_threads=8)
    x = table[features].to_numpy(dtype=float)
    categorical = [features.index("code_id")]
    for start in range(first_day, last_day, config.refit_days):
        test = (day >= start) & (day < min(start + config.refit_days, last_day))
        train = available <= start
        if not test.any() or train.sum() < config.first_train_rows:
            continue
        for names, target, parameters in (
            (["p_home", "p_draw", "p_away"], "outcome", dict(objective="multiclass", num_class=3)),
            (["p_over25"], "over25", dict(objective="binary")),
            (["p_btts"], "btts", dict(objective="binary")),
        ):
            labels = frame.loc[table.index, target].to_numpy()
            dataset = lgb.Dataset(x[train], labels[train], categorical_feature=categorical, free_raw_data=False)
            booster = lgb.train({**common, **parameters}, dataset, num_boost_round=config.rounds)
            predicted = booster.predict(x[test])
            out.loc[table.index[test], names] = predicted.reshape(-1, len(names))
    return out.dropna()


def pool(left: np.ndarray, right: np.ndarray, weight: float) -> np.ndarray:
    """Weighted geometric mean of two distributions over the last axis."""
    combined = np.exp(weight * np.log(np.clip(left, 1e-9, 1)) + (1 - weight) * np.log(np.clip(right, 1e-9, 1)))
    return combined / combined.sum(axis=-1, keepdims=True)


def describe(config) -> dict:
    return asdict(config)
