"""Turns a score grid into market probabilities. Every goal market comes from one grid."""
from __future__ import annotations

import numpy as np

MAX_GOALS = 12
_GOALS = np.arange(MAX_GOALS + 1)
_TOTALS = _GOALS[:, None] + _GOALS[None, :]


def poisson_pmf(rate: np.ndarray) -> np.ndarray:
    """Rows of P(goals = k) for k up to MAX_GOALS, with the tail folded into the last cell."""
    rate = np.asarray(rate, dtype=float)
    pmf = np.zeros((rate.size, MAX_GOALS + 1))
    pmf[:, 0] = np.exp(-rate)
    for goals in range(1, MAX_GOALS + 1):
        pmf[:, goals] = pmf[:, goals - 1] * rate / goals
    pmf[:, -1] += np.clip(1.0 - pmf.sum(axis=1), 0.0, None)
    return pmf


def score_grid(home_rate: np.ndarray, away_rate: np.ndarray, rho: float = 0.0) -> np.ndarray:
    """P(home = i, away = j), with the Dixon-Coles low-score correction when rho is set."""
    grid = poisson_pmf(home_rate)[:, :, None] * poisson_pmf(away_rate)[:, None, :]
    if rho != 0.0:
        home_rate = np.asarray(home_rate, dtype=float)
        away_rate = np.asarray(away_rate, dtype=float)
        grid[:, 0, 0] *= np.clip(1.0 - home_rate * away_rate * rho, 1e-6, None)
        grid[:, 0, 1] *= np.clip(1.0 + home_rate * rho, 1e-6, None)
        grid[:, 1, 0] *= np.clip(1.0 + away_rate * rho, 1e-6, None)
        grid[:, 1, 1] *= np.clip(1.0 - rho, 1e-6, None)
        grid /= grid.sum(axis=(1, 2), keepdims=True)
    return grid


def markets(grid: np.ndarray) -> dict[str, np.ndarray]:
    lower = np.tril(np.ones((MAX_GOALS + 1, MAX_GOALS + 1), dtype=bool), -1)
    home = (grid * lower).sum(axis=(1, 2))
    away = (grid * lower.T).sum(axis=(1, 2))
    draw = 1.0 - home - away
    over = (grid * (_TOTALS > 2.5)).sum(axis=(1, 2))
    no_goal = grid[:, 0, :].sum(axis=1) + grid[:, :, 0].sum(axis=1) - grid[:, 0, 0]
    return {
        "p_home": home, "p_draw": draw, "p_away": away, "p_over25": over, "p_btts": 1.0 - no_goal,
        "xg_home": (grid.sum(axis=2) * _GOALS).sum(axis=1), "xg_away": (grid.sum(axis=1) * _GOALS).sum(axis=1),
    }
