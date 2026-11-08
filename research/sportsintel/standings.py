"""League-table features. A result counts once available, as everywhere else."""
from __future__ import annotations

import heapq

import numpy as np
import pandas as pd

#: Early-season tables are noisy, so points and goal difference per game are shrunk
#: towards the league's usual values as if each team had played this many average games.
PRIOR_GAMES = 3.0
PRIOR_PPG = 1.37
COLUMNS = ["st_ppg_home", "st_ppg_away", "st_gd_home", "st_gd_away", "st_rank_home", "st_rank_away", "prev_ppg_home", "prev_ppg_away"]


def previous_season(label: str) -> str:
    """2026-27 follows 2025-26; a calendar season 2026 follows 2025."""
    if len(label) == 7 and label[4] == "-":
        start = int(label[:4]) - 1
        return f"{start}-{str(start + 1)[2:]}"
    return str(int(label) - 1) if label.isdigit() else ""


def league_table(frame: pd.DataFrame) -> pd.DataFrame:
    """For each match, both teams' standing in their competition and season before kickoff."""
    table: dict[tuple[str, str], dict[str, list[float]]] = {}
    pending: list[tuple[int, int]] = []
    rows = frame[["code", "season", "home_key", "away_key", "day", "available_day", "ft_home", "ft_away"]].to_numpy()
    out = np.full((len(rows), len(COLUMNS)), np.nan)

    def entry(code: str, season: str, team: str) -> list[float]:
        return table.setdefault((code, season), {}).setdefault(team, [0.0, 0.0, 0.0])  # points, goal difference, played

    def standing(code: str, season: str, team: str) -> tuple[float, float, float]:
        teams = table.get((code, season), {})
        points, difference, played = teams.get(team, [0.0, 0.0, 0.0])
        ppg = (points + PRIOR_PPG * PRIOR_GAMES) / (played + PRIOR_GAMES)
        gd = difference / (played + PRIOR_GAMES)
        ranked = sorted(((value[0], value[1]) for value in teams.values() if value[2] > 0), reverse=True)
        if played == 0 or len(ranked) < 2:
            return ppg, gd, np.nan
        # 0 is top of the table and 1 the bottom, so leagues of any size compare.
        return ppg, gd, ranked.index((points, difference)) / (len(ranked) - 1)

    def final_ppg(code: str, season: str, team: str) -> float:
        points, _difference, played = table.get((code, previous_season(season)), {}).get(team, [0.0, 0.0, 0.0])
        return points / played if played >= 10 else np.nan

    for index, (code, season, home, away, day, _available, _fh, _fa) in enumerate(rows):
        while pending and pending[0][0] <= day:
            _, done = heapq.heappop(pending)
            d_code, d_season, h, a = rows[done][0], rows[done][1], rows[done][2], rows[done][3]
            gh, ga = int(rows[done][6]), int(rows[done][7])
            home_row, away_row = entry(d_code, d_season, h), entry(d_code, d_season, a)
            home_row[0] += 3 if gh > ga else 1 if gh == ga else 0
            away_row[0] += 3 if ga > gh else 1 if gh == ga else 0
            home_row[1] += gh - ga
            away_row[1] += ga - gh
            home_row[2] += 1
            away_row[2] += 1
        ppg_h, gd_h, rank_h = standing(code, season, home)
        ppg_a, gd_a, rank_a = standing(code, season, away)
        out[index] = (ppg_h, ppg_a, gd_h, gd_a, rank_h, rank_a, final_ppg(code, season, home), final_ppg(code, season, away))
        heapq.heappush(pending, (int(rows[index][5]), index))

    return pd.DataFrame(out, columns=COLUMNS, index=frame.index)
