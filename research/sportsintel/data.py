"""Loads modelling data and applies the availability rule."""
from __future__ import annotations

import pandas as pd

HOLDOUT_FROM = "2025-07-01"
#: A result is usable two full days after its match date (policy v1, docs/POINT_IN_TIME.md).
AVAILABILITY_DAYS = 2
#: Knockout cups have no double round-robin, so goal models are not fitted to them.
CUPS = frozenset({"uefa.cl", "copa.l"})


def load(path: str) -> pd.DataFrame:
    frame = pd.read_csv(path, dtype={"season": str, "round": str, "stage": str, "time": str})
    return prepare(frame)


def prepare(frame: pd.DataFrame) -> pd.DataFrame:
    frame = frame.copy()
    frame["date"] = pd.to_datetime(frame["date"])
    frame["day"] = (frame["date"] - pd.Timestamp("2000-01-01")).dt.days.astype(int)
    frame["available_day"] = frame["day"] + AVAILABILITY_DAYS
    frame["outcome"] = (frame["ft_home"] < frame["ft_away"]).astype(int) * 2 + (frame["ft_home"] == frame["ft_away"]).astype(int)
    frame["over25"] = ((frame["ft_home"] + frame["ft_away"]) > 2.5).astype(int)
    frame["btts"] = ((frame["ft_home"] > 0) & (frame["ft_away"] > 0)).astype(int)
    return frame.sort_values(["day", "natural_key"]).reset_index(drop=True)


def day_of(date: str) -> int:
    return int((pd.Timestamp(date) - pd.Timestamp("2000-01-01")).days)


def assert_no_holdout(frame: pd.DataFrame) -> None:
    """Development code calls this, so holdout rows cannot enter by accident."""
    if (frame["date"] >= pd.Timestamp(HOLDOUT_FROM)).any():
        raise ValueError("Holdout rows reached development code.")
