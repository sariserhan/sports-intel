"""Pre-match features. Results count only once available; fixture dates count at once."""
from __future__ import annotations

from collections import deque

import numpy as np
import pandas as pd

FORM_WINDOW = 5
COLUMNS = ["form_pts_home", "form_pts_away", "form_gf_home", "form_gf_away", "form_ga_home", "form_ga_away",
           "rest_home", "rest_away", "played_home", "played_away", "known_home", "known_away"]


def team_form(frame: pd.DataFrame) -> pd.DataFrame:
    history: dict[str, deque] = {}
    last_day: dict[str, int] = {}
    played: dict[tuple[str, str, str], int] = {}
    rows = frame[["home_key", "away_key", "day", "available_day", "ft_home", "ft_away", "code", "season"]].to_numpy()
    out = np.full((len(rows), len(COLUMNS)), np.nan)

    def form(team: str, day: int):
        known = [entry for entry in history.get(team, ()) if entry[0] <= day][-FORM_WINDOW:]
        if not known:
            return (np.nan, np.nan, np.nan, 0)
        return (float(np.mean([entry[1] for entry in known])), float(np.mean([entry[2] for entry in known])),
                float(np.mean([entry[3] for entry in known])), len(known))

    for index, (home, away, day, available, gh, ga, code, season) in enumerate(rows):
        pts_h, gf_h, ga_h, known_h = form(home, day)
        pts_a, gf_a, ga_a, known_a = form(away, day)
        rest_h = day - last_day[home] if home in last_day else np.nan
        rest_a = day - last_day[away] if away in last_day else np.nan
        out[index] = (pts_h, pts_a, gf_h, gf_a, ga_h, ga_a, rest_h, rest_a,
                      played.get((home, code, season), 0), played.get((away, code, season), 0), known_h, known_a)
        points_home = 3 if gh > ga else 1 if gh == ga else 0
        points_away = 3 if ga > gh else 1 if gh == ga else 0
        history.setdefault(home, deque(maxlen=FORM_WINDOW * 3)).append((available, points_home, gh, ga))
        history.setdefault(away, deque(maxlen=FORM_WINDOW * 3)).append((available, points_away, ga, gh))
        last_day[home] = last_day[away] = day
        played[(home, code, season)] = played.get((home, code, season), 0) + 1
        played[(away, code, season)] = played.get((away, code, season), 0) + 1

    return pd.DataFrame(out, columns=COLUMNS, index=frame.index)
