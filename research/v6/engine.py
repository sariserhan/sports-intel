"""Price-free V6. Every weight is estimated before the evaluation block starts."""

from collections import defaultdict
from datetime import timedelta

import numpy as np
from analyst.v4_features import matrix
from lightgbm import LGBMClassifier
from scipy.optimize import minimize_scalar
from scipy.special import softmax
from scipy.stats import skellam
from sklearn.linear_model import PoissonRegressor
from v5 import engine as v5
from v5.features import SEED, at

PRIOR = {"V5core": 0.35, "goals": 0.30, "matchup": 0.23, "draw": 0.12}


def enrich(x):
    f = dict(x)
    for k in (
        "rest",
        "load14",
        "minutes14",
        "attack",
        "keeper",
        "midfield",
        "defence",
        "press",
        "poss",
        "form",
        "schedule",
        "quality",
        "ppg",
        "sot_for",
        "chemistry",
    ):
        if "h_" + k in x and "a_" + k in x:
            f["gap_" + k] = x["h_" + k] - x["a_" + k]
    for s, o in (("h_", "a_"), ("a_", "h_")):
        for k, other, name in (
            ("press", "poss", "press_possession"),
            ("attack", "defence", "attack_defence"),
            ("load14", "rest", "congestion"),
            ("back3", "press", "shape_press"),
        ):
            if s + k in x and o + other in x:
                f[s + name] = x[s + k] * x[o + other]
        for key in ("proxy_xg", "observed_xg"):
            if s + key in x and o + key + "a" in x:
                f[s + key + "_match"] = (x[s + key] + x[o + key + "a"]) / 2
    for key in ("proxy_xg_match", "observed_xg_match", "draws", "venue_for"):
        if "h_" + key in f and "a_" + key in f:
            h, a = f["h_" + key], f["a_" + key]
            f["sum_" + key], f["balance_" + key] = h + a, abs(h - a)
    return f


def scoring(x, home):
    s, o = ("h_", "a_") if home else ("a_", "h_")
    sign = 1 if home else -1
    # Both teams share the fitted coefficients. Missing observations use training means.
    return [
        int(home),
        sign * x["elo"],
        x["league_rate"],
        sign * x["league_home"],
        x[s + "venue_for"],
        x[o + "venue_against"],
    ] + [
        x.get(side + k, np.nan)
        for side, keys in (
            (s, ("proxy_xg", "observed_xg", "attack", "sot_for", "quality", "conversion", "attack_delta")),
            (o, ("proxy_xga", "observed_xga", "defence", "keeper", "save_rate", "defence_delta")),
            (s, ("form", "schedule", "ppg", "poss", "press", "load14", "rest", "midfield", "chemistry")),
            (o, ("form", "schedule", "ppg", "poss", "press", "load14", "rest", "midfield", "chemistry")),
        )
        for k in keys
    ]


def goal_matrix(rows):
    return np.array([scoring(x, h) for _, x, _ in rows for h in (True, False)], float)


def fit_experts(rows):
    x = goal_matrix(rows)
    count = np.isfinite(x).sum(0).clip(min=1)
    mu = np.nansum(x, 0) / count
    scale = np.sqrt(np.nansum((x - mu) ** 2, 0) / count).clip(min=0.001)
    y = [m[k] for m, _, _ in rows for k in ("hs", "as")]
    reg = PoissonRegressor(alpha=0.12, max_iter=200).fit(np.nan_to_num((x - mu) / scale).clip(-4, 4), y)
    fs = [enrich(r[1]) for r in rows]
    keys = sorted(set().union(*(f.keys() for f in fs)))
    features = matrix(fs, keys)
    target = np.array([y for _, _, y in rows])

    def tree(y, leaves):
        return LGBMClassifier(
            n_estimators=115,
            learning_rate=0.038,
            num_leaves=leaves,
            min_child_samples=110,
            reg_lambda=14,
            n_jobs=2,
            random_state=SEED,
            verbosity=-1,
            deterministic=True,
            force_col_wise=True,
        ).fit(features, y)

    return reg, mu, scale, keys, tree(target, 11), tree((target == 1).astype(int), 6), v5.fit(rows)


def experts(model, rows):
    reg, mu, scale, keys, tree, draw, base = model
    features = matrix([enrich(r[1]) for r in rows], keys)
    goals = reg.predict(np.nan_to_num((goal_matrix(rows) - mu) / scale).clip(-4, 4)).reshape(-1, 2)
    h, a = goals.clip(0.15, 5).T
    p = np.column_stack([skellam.sf(0, h, a), skellam.pmf(0, h, a), skellam.cdf(-1, h, a)])
    matchup = tree.booster_.predict(features, num_threads=2)
    binary = draw.booster_.predict(features, num_threads=2)
    return dict(
        V5core=v5.predict(base, rows)["V5"],
        goals=p,
        matchup=matchup,
        draw=v5.draw_adjust((p + matchup) / 2, binary),
    )


def groups(m, x):
    return (
        "league:" + m["league"],
        "close:" + str(x["absolute_gap"] < 65),
        "low:" + str(x["expected_total"] < 2.5),
    )


def learn(rows, scores):
    """Shrink local deviations toward the global fit, especially for rare competitions."""
    y = np.array([r[2] for r in rows])
    risk = np.column_stack([v5.losses(scores[k], y) for k in PRIOR])
    global_risk = risk.mean(0)
    groups_by_id = defaultdict(list)
    for i, (m, x, _) in enumerate(rows):
        for label in groups(m, x):
            groups_by_id[label].append(i)
    local = {
        k: (risk[ix].mean(0) - global_risk) * len(ix) / (len(ix) + 400) for k, ix in groups_by_id.items()
    }
    return global_risk, local


def combine(rows, scores, params):
    risk, local = params
    adj = np.array([risk + sum(local.get(k, 0) for k in groups(m, x)) / 3 for m, x, _ in rows])
    w = softmax(np.log(list(PRIOR.values())) - 35 * adj, axis=1)
    return softmax(sum(w[:, j, None] * np.log(v5.norm(scores[k])) for j, k in enumerate(PRIOR)), axis=1)


def temperature(p, y):
    """A separate experimental correction, regularized toward no change."""

    def objective(scale):
        q = softmax(scale * np.log(v5.norm(p)), axis=1)
        return v5.losses(q, y).sum() + 20 * (scale - 1) ** 2

    return minimize_scalar(objective, bounds=(0.75, 1.25), method="bounded").x


def forecast(train, test):
    n = min(3600, len(train) // 5)
    if n < 500:
        raise ValueError("Insufficient V6 training history")
    validation = train[-n:]
    cutoff = at(validation[0][0]["date"]) - timedelta(hours=4)
    early = [r for r in train[:-n] if at(r[0]["date"]) <= cutoff]
    val_scores = experts(fit_experts(early), validation)
    params = learn(validation, val_scores)
    # Fit a temperature challenger on a separate validation tail with earlier-only weights.
    split = 2 * n // 3
    boundary = at(validation[split][0]["date"]) - timedelta(hours=4)
    stop = sum(at(r[0]["date"]) <= boundary for r in validation[:split])
    first = learn(validation[:stop], {k: v[:stop] for k, v in val_scores.items()})
    tail = combine(validation[split:], {k: v[split:] for k, v in val_scores.items()}, first)
    scale = temperature(tail, np.array([r[2] for r in validation[split:]]))
    scores = experts(fit_experts(train), test)
    scores["V6"] = combine(test, scores, params)
    scores["temperature"] = softmax(scale * np.log(scores["V6"]), axis=1)
    return scores
