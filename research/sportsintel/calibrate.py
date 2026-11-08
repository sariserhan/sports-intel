"""Walk-forward recalibration. Each window is corrected using only earlier predictions whose results were known."""
from __future__ import annotations

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

COLUMNS = ["p_home", "p_draw", "p_away"]


def recalibrate(frame: pd.DataFrame, probabilities: pd.DataFrame, first_day: int, last_day: int, refit_days: int = 182, min_rows: int = 3000) -> pd.DataFrame:
    """A multinomial logistic map from log-probabilities to outcomes, refitted every window.

    It can stretch home and away apart and steady the draw, which a single temperature cannot.
    A window with too little history is left as it was rather than guessed.
    """
    rows = probabilities.dropna(subset=COLUMNS).index
    day = frame.loc[rows, "day"].to_numpy()
    available = frame.loc[rows, "available_day"].to_numpy()
    outcome = frame.loc[rows, "outcome"].to_numpy()
    x = np.log(np.clip(probabilities.loc[rows, COLUMNS].to_numpy(dtype=float), 1e-6, 1))
    out = probabilities.copy()
    for start in range(first_day, last_day, refit_days):
        test = (day >= start) & (day < min(start + refit_days, last_day))
        train = available <= start
        if not test.any() or train.sum() < min_rows:
            continue
        model = LogisticRegression(C=100.0, max_iter=500).fit(x[train], outcome[train])
        out.loc[rows[test], COLUMNS] = model.predict_proba(x[test])
    return out
