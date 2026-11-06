"""Independent Poisson and Dixon-Coles goal models, fitted with time decay."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy.optimize import minimize, minimize_scalar

#: Below this, a competition has too little history to fit team strengths.
MIN_TRAINING_MATCHES = 150


@dataclass(frozen=True)
class GoalConfig:
    decay_per_day: float = 0.002
    ridge: float = 1.0
    lookback_days: int = 1460
    dixon_coles: bool = True


@dataclass
class GoalFit:
    teams: dict[str, int]
    intercept: float
    home: float
    attack: np.ndarray
    defence: np.ndarray
    rho: float
    new_attack: float
    new_defence: float
    converged: bool


def _objective(parameters, home_index, away_index, home_goals, away_goals, weight, team_count, ridge):
    intercept, home = parameters[0], parameters[1]
    attack, defence = parameters[2:2 + team_count], parameters[2 + team_count:]
    log_home = intercept + home + attack[home_index] - defence[away_index]
    log_away = intercept + attack[away_index] - defence[home_index]
    rate_home, rate_away = np.exp(log_home), np.exp(log_away)
    loss = np.sum(weight * (rate_home - home_goals * log_home + rate_away - away_goals * log_away))
    residual_home = weight * (rate_home - home_goals)
    residual_away = weight * (rate_away - away_goals)
    gradient = np.zeros_like(parameters)
    gradient[0] = residual_home.sum() + residual_away.sum()
    gradient[1] = residual_home.sum()
    gradient[2:2 + team_count] = np.bincount(home_index, residual_home, team_count) + np.bincount(away_index, residual_away, team_count)
    gradient[2 + team_count:] = -np.bincount(away_index, residual_home, team_count) - np.bincount(home_index, residual_away, team_count)
    penalty = parameters[2:]
    return loss + ridge * np.sum(penalty ** 2), gradient + np.concatenate(([0.0, 0.0], 2.0 * ridge * penalty))


def _fit_rho(rate_home, rate_away, home_goals, away_goals, weight) -> float:
    """Profiles rho given the fitted rates. A two-step fit of the Dixon-Coles likelihood."""
    low = (home_goals <= 1) & (away_goals <= 1)
    h, a, gh, ga, w = rate_home[low], rate_away[low], home_goals[low], away_goals[low], weight[low]

    def loss(rho: float) -> float:
        tau = np.ones_like(h)
        tau[(gh == 0) & (ga == 0)] = (1 - h * a * rho)[(gh == 0) & (ga == 0)]
        tau[(gh == 0) & (ga == 1)] = (1 + h * rho)[(gh == 0) & (ga == 1)]
        tau[(gh == 1) & (ga == 0)] = (1 + a * rho)[(gh == 1) & (ga == 0)]
        tau[(gh == 1) & (ga == 1)] = 1 - rho
        return -float(np.sum(w * np.log(np.clip(tau, 1e-6, None))))

    return float(minimize_scalar(loss, bounds=(-0.3, 0.2), method="bounded").x)


def fit(train: pd.DataFrame, cutoff_day: int, config: GoalConfig, warm: GoalFit | None = None) -> GoalFit | None:
    """Fits on rows whose result was available by cutoff_day."""
    window = train[(train["available_day"] <= cutoff_day) & (train["day"] >= cutoff_day - config.lookback_days)]
    if len(window) < MIN_TRAINING_MATCHES:
        return None
    names = sorted(set(window["home_key"]) | set(window["away_key"]))
    teams = {name: index for index, name in enumerate(names)}
    home_index = window["home_key"].map(teams).to_numpy()
    away_index = window["away_key"].map(teams).to_numpy()
    home_goals = window["ft_home"].to_numpy(float)
    away_goals = window["ft_away"].to_numpy(float)
    weight = np.exp(-config.decay_per_day * (cutoff_day - window["day"].to_numpy(float)))

    count = len(names)
    start = np.zeros(2 + 2 * count)
    start[0], start[1] = 0.25, 0.25
    if warm is not None:
        start[0], start[1] = warm.intercept, warm.home
        for name, index in teams.items():
            if name in warm.teams:
                start[2 + index] = warm.attack[warm.teams[name]]
                start[2 + count + index] = warm.defence[warm.teams[name]]

    solution = minimize(
        _objective, start, args=(home_index, away_index, home_goals, away_goals, weight, count, config.ridge),
        jac=True, method="L-BFGS-B", options={"maxiter": 200},
    )
    attack, defence = solution.x[2:2 + count], solution.x[2 + count:]
    intercept, home = solution.x[0], solution.x[1]
    rate_home = np.exp(intercept + home + attack[home_index] - defence[away_index])
    rate_away = np.exp(intercept + attack[away_index] - defence[home_index])
    rho = _fit_rho(rate_home, rate_away, home_goals, away_goals, weight) if config.dixon_coles else 0.0

    # A team with no history here is usually promoted, and promoted teams are
    # below average. It starts at the weakest third of the fitted teams.
    strength = attack + defence
    weak = strength <= np.quantile(strength, 1 / 3)
    return GoalFit(teams, intercept, home, attack, defence, rho, float(attack[weak].mean()), float(defence[weak].mean()), bool(solution.success))


def predict_rates(model: GoalFit, frame: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Expected goals for each row. Rates plus rho rebuild the whole score grid."""
    attack = lambda team: model.attack[model.teams[team]] if team in model.teams else model.new_attack
    defence = lambda team: model.defence[model.teams[team]] if team in model.teams else model.new_defence
    home_attack = np.array([attack(team) for team in frame["home_key"]])
    away_attack = np.array([attack(team) for team in frame["away_key"]])
    home_defence = np.array([defence(team) for team in frame["home_key"]])
    away_defence = np.array([defence(team) for team in frame["away_key"]])
    return (np.exp(model.intercept + model.home + home_attack - away_defence),
            np.exp(model.intercept + away_attack - home_defence))
