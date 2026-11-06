"""Scores probabilities. Lower is better for every loss here."""
from __future__ import annotations

import numpy as np

EPS = 1e-12


def log_loss_multi(probabilities: np.ndarray, outcome: np.ndarray) -> np.ndarray:
    return -np.log(np.clip(probabilities[np.arange(len(outcome)), outcome], EPS, 1.0))


def log_loss_binary(probability: np.ndarray, outcome: np.ndarray) -> np.ndarray:
    p = np.clip(probability, EPS, 1 - EPS)
    return -(outcome * np.log(p) + (1 - outcome) * np.log(1 - p))


def brier_multi(probabilities: np.ndarray, outcome: np.ndarray) -> np.ndarray:
    actual = np.eye(probabilities.shape[1])[outcome]
    return np.sum((probabilities - actual) ** 2, axis=1)


def brier_binary(probability: np.ndarray, outcome: np.ndarray) -> np.ndarray:
    return (probability - outcome) ** 2


def rps(probabilities: np.ndarray, outcome: np.ndarray) -> np.ndarray:
    """Ranked probability score. Home, draw, away are ordered, so a near miss counts."""
    actual = np.eye(3)[outcome]
    return 0.5 * np.sum((np.cumsum(probabilities, axis=1)[:, :2] - np.cumsum(actual, axis=1)[:, :2]) ** 2, axis=1)


def calibration(probability: np.ndarray, outcome: np.ndarray, bins: int = 10) -> dict:
    """Equal-count bins. ECE is the gap between stated and observed rates, weighted by size."""
    order = np.argsort(probability, kind="stable")
    table, ece = [], 0.0
    for chunk in np.array_split(order, bins):
        if not len(chunk):
            continue
        stated, observed = float(probability[chunk].mean()), float(outcome[chunk].mean())
        ece += len(chunk) / len(probability) * abs(stated - observed)
        table.append({"n": int(len(chunk)), "stated": round(stated, 4), "observed": round(observed, 4)})
    return {"ece": round(ece, 5), "bins": table, "slope": round(calibration_slope(probability, outcome), 3)}


def calibration_slope(probability: np.ndarray, outcome: np.ndarray) -> float:
    """1 is ideal. Below 1 the probabilities are too extreme; above 1 too timid."""
    p = np.clip(probability, 1e-6, 1 - 1e-6)
    x = np.log(p / (1 - p))
    beta = np.array([0.0, 1.0])
    design = np.column_stack((np.ones_like(x), x))
    for _ in range(25):
        mu = 1 / (1 + np.exp(-design @ beta))
        weight = np.clip(mu * (1 - mu), 1e-9, None)
        hessian = design.T @ (design * weight[:, None])
        beta = beta + np.linalg.solve(hessian, design.T @ (outcome - mu))
    return float(beta[1])


def paired_interval(left: np.ndarray, right: np.ndarray, clusters: np.ndarray, draws: int = 2000, seed: int = 7) -> dict:
    """Bootstrap of mean(left - right), resampling match days, since a day's games share shocks."""
    difference = left - right
    labels, inverse = np.unique(clusters, return_inverse=True)
    totals = np.bincount(inverse, difference, len(labels))
    sizes = np.bincount(inverse, minlength=len(labels))
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, len(labels), size=(draws, len(labels)))
    means = totals[picks].sum(axis=1) / np.clip(sizes[picks].sum(axis=1), 1, None)
    low, high = np.quantile(means, [0.025, 0.975])
    return {"mean": round(float(difference.mean()), 5), "low": round(float(low), 5), "high": round(float(high), 5)}
