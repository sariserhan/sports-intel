"""The one combination `market-info-v1` allows: a two-weight log opinion pool, pulled toward the market."""
from __future__ import annotations

import numpy as np
from scipy.optimize import minimize

MARKET_ONLY = (1.0, 0.0)


def combine(market: np.ndarray, model: np.ndarray, weights: tuple[float, float]) -> np.ndarray:
    a, b = weights
    scores = a * np.log(market) + b * np.log(model)
    scores -= scores.max(axis=1, keepdims=True)
    raised = np.exp(scores)
    return raised / raised.sum(axis=1, keepdims=True)


def log_losses(probabilities: np.ndarray, outcome: np.ndarray) -> np.ndarray:
    return -np.log(probabilities[np.arange(len(outcome)), outcome])


def fit(market: np.ndarray, model: np.ndarray, outcome: np.ndarray, ridge: float) -> tuple[float, float]:
    """Mean log loss plus a penalty toward market alone, scaled so ridge means the same at any sample size."""
    def objective(weights: np.ndarray) -> float:
        penalty = ridge * ((weights[0] - 1) ** 2 + weights[1] ** 2) / len(outcome)
        return float(log_losses(combine(market, model, tuple(weights)), outcome).mean() + penalty)

    found = minimize(objective, np.array(MARKET_ONLY), method="BFGS")
    return float(found.x[0]), float(found.x[1])


def choose(market: np.ndarray, model: np.ndarray, outcome: np.ndarray, fit_rows: int, candidates: list[float]) -> dict:
    """Picks the penalty on validation only, then refits on fit and validation together."""
    train, check = np.arange(fit_rows), np.arange(fit_rows, len(outcome))
    trials = []
    for ridge in candidates:
        weights = fit(market[train], model[train], outcome[train], ridge)
        trials.append({"lambda": ridge, "validation_log_loss": float(log_losses(combine(market[check], model[check], weights), outcome[check]).mean())})
    best = min(trials, key=lambda trial: trial["validation_log_loss"])
    a, b = fit(market, model, outcome, best["lambda"])
    return {"a": a, "b": b, "lambda": best["lambda"], "trials": trials}


def week_interval(differences: np.ndarray, weeks: np.ndarray, draws: int = 10000, seed: int = 20261106) -> tuple[float, float]:
    """A 95% percentile interval on the mean, resampling calendar weeks."""
    rng = np.random.default_rng(seed)
    labels, inverse = np.unique(weeks, return_inverse=True)
    totals = np.bincount(inverse, weights=differences, minlength=len(labels))
    counts = np.bincount(inverse, minlength=len(labels))
    picks = rng.integers(0, len(labels), size=(draws, len(labels)))
    means = totals[picks].sum(axis=1) / counts[picks].sum(axis=1)
    return float(np.percentile(means, 2.5)), float(np.percentile(means, 97.5))
