"""NFL Analyst challenger. All matchup features come from earlier games this season."""

import datetime as dt
from collections import defaultdict, deque
from dataclasses import dataclass, field

import us_analyst
from nfl_units import UnitHistory

MODELS = {
    "elo": ["elo"],
    "raw": ["elo", "raw"],
    "situation": ["elo", "situation"],
    "context": ["elo", "context"],
}
CELL_PRIOR = 40
TEAM_PRIOR = 100
MIN_HISTORY = 3
DELAY = dt.timedelta(days=2)


def day(game):
    return dt.date.fromisoformat(game["date"][:10])


@dataclass
class Sample:
    attempts: int = 0
    successes: int = 0

    def add(self, n, hits):
        self.attempts += n
        self.successes += hits

    def rate(self, prior, weight=CELL_PRIOR):
        return (self.successes + weight * prior) / (self.attempts + weight)


@dataclass
class Passing:
    games: int = 0
    total: Sample = field(default_factory=Sample)
    cells: dict = field(default_factory=lambda: defaultdict(Sample))

    def add(self, cell, n, hits):
        self.total.add(n, hits)
        self.cells[cell].add(n, hits)

    def profile(self, expectations):
        """Residuals per passing play, pulled toward league average for small samples."""
        expected = dict.fromkeys(("raw", "situation", "context"), 0.0)
        for cell, sample in self.cells.items():
            for name, rate in zip(expected, expectations[cell]):
                expected[name] += sample.attempts * rate
        return {
            "games": self.games,
            "plays": self.total.attempts,
            "successes": self.total.successes,
            "deep": sum(s.attempts for k, s in self.cells.items() if k[-1] == "deep"),
            **{
                k: (self.total.successes - e) / (self.total.attempts + TEAM_PRIOR)
                for k, e in expected.items()
            },
        }


def references(league):
    """Expected success from prior league plays, pooled across sparse situations.

    For a labeled throw, compare its depth with other labeled throws in that
    situation. Center the two offsets so they do not change the situation mean.
    Sacks and throws of unknown depth retain the situation expectation.
    """
    avg = league.total.successes / league.total.attempts
    situations = defaultdict(Sample)
    for cell, sample in league.cells.items():
        situations[cell[:-1]].add(sample.attempts, sample.successes)
    rates = {}
    for situation, sample in situations.items():
        base = sample.rate(avg)
        short, deep = [league.cells.get((*situation, k), Sample()) for k in ("short", "deep")]
        labeled = short.attempts + deep.attempts
        difference = deep.rate(base) - short.rate(base)
        for band, offset in (("short", -deep.attempts), ("deep", short.attempts), ("unknown", 0)):
            rate = base + difference * offset / max(1, labeled)
            rates[(*situation, band)] = (avg, base, min(1, max(0, rate)))
    return rates


class Season:
    def __init__(self):
        self.league = Passing()
        self.units = UnitHistory()
        self.attack = defaultdict(Passing)
        self.allowed = defaultdict(Passing)

    def record(self, game, result):
        home, away = game["hid"], game["aid"]
        if result["teams"] != [home, away]:
            raise ValueError(f"Team IDs changed for {game['id']}")
        if {row[0] for row in result["plays"]} != {home, away}:
            raise ValueError(f"Incomplete passing data for {game['id']}")
        if "units" in result:
            self.units.record(game, result["units"])
        for team in (home, away):
            self.attack[team].games += 1
            self.allowed[team].games += 1
        for team, down, distance, red, depth, success, n in result["plays"]:
            other = away if team == home else home
            for sample in (self.league, self.attack[team], self.allowed[other]):
                sample.add((down, distance, red, depth), n, n * success)

    def matchup(self, home, away):
        if min(self.attack[home].games, self.attack[away].games) < MIN_HISTORY:
            return None
        rates = references(self.league)
        detail = {}
        for team, side in ((home, "home"), (away, "away")):
            detail[side] = {
                "offense": self.attack[team].profile(rates),
                "allowed": self.allowed[team].profile(rates),
            }
        features = self.units.matchup(home, away)
        avg = self.league.total.successes / self.league.total.attempts
        forecasts = {}
        for side, opponent in (("home", "away"), ("away", "home")):
            attack, allowed = detail[side]["offense"], detail[opponent]["allowed"]
            forecasts[side] = {"league": avg, "offense": avg + attack["raw"]}
            for name in ("raw", "situation", "context"):
                forecasts[side][name] = min(1, max(0, avg + attack[name] + allowed[name]))
        features["passing"] = forecasts
        for name in ("raw", "situation", "context"):
            # Home offense faces away defense, away offense faces home defense.
            features[name] = (
                detail["home"]["offense"][name]
                + detail["away"]["allowed"][name]
                - detail["away"]["offense"][name]
                - detail["home"]["allowed"][name]
            )
        features["detail"] = detail
        return features


def rows(games, results):
    """Replay under the two-UTC-day delay. Only finalized scores advance state."""
    games = sorted(
        (g for g in games if g["league"] == "nfl" and g["stage"] in ("regular-season", "post-season")),
        key=lambda g: g["date"],
    )
    if len({g["id"] for g in games}) != len(games):
        raise ValueError("Duplicate NFL game ID")
    # Use the Analyst's exact pregame Elo. No player lists or prices enter the feature path.
    # A team's Elo only moves on its games. Check the result delay before reusing it.
    last = {}
    for g in games:
        if (g["hs"] is None) != (g["as"] is None) or (g["hs"] is not None) != (
            g["state"] == "post" and g["done"]
        ):
            raise ValueError("Inconsistent NFL score and game status")
        for team in (g["hid"], g["aid"]):
            if team in last and last[team] + DELAY > day(g):
                raise ValueError("NFL schedule violates Elo result delay")
            if g["done"]:
                last[team] = day(g)
    analyst = {g["id"]: (f["elo"], y) for g, f, y in us_analyst.rows(games, {}, upcoming=True)}
    seasons = defaultdict(Season)
    pending = deque()
    out = []
    for game in games:
        cutoff = day(game)
        while pending and day(pending[0]) + DELAY <= cutoff:
            prior = pending.popleft()
            seasons[prior["season"]].record(prior, results[prior["id"]])
        if game.get("hs") is not None:
            pending.append(game)
        if game["id"] not in analyst:
            continue
        elo, y = analyst[game["id"]]
        features = seasons[game["season"]].matchup(game["hid"], game["aid"])
        if features is not None:
            features["elo"] = elo
            out.append((game, features, y))
    return out


def predict(train, test, models=MODELS):
    """Same fit, rows and Elo for every model. Only the passing feature varies."""
    if not test or len(train) < us_analyst.MIN_TRAIN["football"] or len({r[2] for r in train}) < 2:
        return []
    probs = {name: us_analyst.fit_predict(train, test, columns) for name, columns in models.items()}
    return [
        {
            "id": g["id"],
            "kickoff": g["date"],
            "season": g["season"],
            "home": g["home"],
            "away": g["away"],
            "hid": g["hid"],
            "aid": g["aid"],
            "training_games": len(train),
            "won": y,
            "passing": f["passing"],
            **({"units_detail": f["units_detail"]} if "combined" in models else {}),
            **{name: float(p[i]) for name, p in probs.items()},
        }
        for i, (g, f, y) in enumerate(test)
    ]


def replay(rs, start="2022-09", models=MODELS):
    """Refit at each month boundary, then update matchup features game by game."""
    finished = [r for r in rs if r[2] is not None]
    forecasts = []
    for month in sorted({r[0]["date"][:7] for r in finished if r[0]["date"][:7] >= start}):
        cutoff = dt.date.fromisoformat(month + "-01")
        train = [r for r in finished if day(r[0]) + DELAY <= cutoff]
        test = [r for r in finished if r[0]["date"][:7] == month]
        forecasts.extend(predict(train, test, models))
    return forecasts
