"""Elo team strength. Results enter only once they are available."""
from __future__ import annotations

import heapq
from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class EloConfig:
    k: float = 20.0
    home_advantage: float = 65.0
    season_regression: float = 0.25
    promoted_gap: float = 100.0
    use_margin: bool = True


def _margin(goal_difference: int) -> float:
    return float(np.log1p(abs(goal_difference)) + 1.0) / 1.7 if goal_difference else 1.0


def rate(frame: pd.DataFrame, config: EloConfig = EloConfig()) -> pd.DataFrame:
    """Pre-match ratings for each row, built only from earlier available results."""
    ratings: dict[str, float] = {}
    last_season: dict[tuple[str, str], str] = {}
    competition_teams: dict[str, set[str]] = {}
    pending: list[tuple[int, int]] = []
    rows = frame[["code", "season", "home_key", "away_key", "day", "available_day", "ft_home", "ft_away"]].to_numpy()
    out = np.zeros((len(rows), 4))

    def competition_mean(code: str) -> float:
        teams = competition_teams.get(code)
        return float(np.mean([ratings[team] for team in teams])) if teams else 1500.0

    def enter(team: str, code: str, season: str) -> int:
        """Starts or regresses a team. Returns 1 if the competition has not seen it before."""
        seen = (team, code) in last_season
        if team not in ratings:
            ratings[team] = competition_mean(code) - config.promoted_gap if competition_teams.get(code) else 1500.0
        elif seen and last_season[(team, code)] != season:
            ratings[team] += config.season_regression * (competition_mean(code) - ratings[team])
        last_season[(team, code)] = season
        competition_teams.setdefault(code, set()).add(team)
        return 0 if seen else 1

    for index, (code, season, home, away, day, _available, _fh, _fa) in enumerate(rows):
        while pending and pending[0][0] <= day:
            _, done = heapq.heappop(pending)
            h, a = rows[done][2], rows[done][3]
            gh, ga = int(rows[done][6]), int(rows[done][7])
            expected = 1.0 / (1.0 + 10.0 ** (-(ratings[h] + config.home_advantage - ratings[a]) / 400.0))
            actual = 1.0 if gh > ga else 0.5 if gh == ga else 0.0
            step = config.k * (_margin(gh - ga) if config.use_margin else 1.0) * (actual - expected)
            ratings[h] += step
            ratings[a] -= step
        new_home = enter(home, code, season)
        new_away = enter(away, code, season)
        out[index] = (ratings[home], ratings[away], new_home, new_away)
        heapq.heappush(pending, (int(rows[index][5]), index))

    return pd.DataFrame(out, columns=["elo_home", "elo_away", "new_home", "new_away"], index=frame.index)
