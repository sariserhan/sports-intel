"""The technical side of a game for the Build a slip page: each team's last games, how they played
in them, how they do at this venue, and the two teams' recent meetings.

Everything comes from results the collectors already saved before kickoff (research/engine for
football with shots, shots on target, possession and corners; research/multi for the American
sports with scores only). Nothing here is a price or a chance: the page reads these numbers
against the bet on the slip and says which leg the form argues against. These reads are
descriptive and have not been tested against results the way the engine's chances have.

Keys are short because every priced game of the week carries one:
  n games used; gf, ga for and against per game; w, d, l results; cs clean sheets; fts failed to score;
  sf, sa shots and tf, ta shots on target per game, pos possession share, ns games with those stats;
  last [date, opponent, "h" or "a", for, against], newest first; v the same totals at this game's venue;
  h2h [date, current home team hosted (1) or not (0), current home team's goals, current away team's goals],
  the last four meetings newest first, from the collectors' games and the older ones in research/past_results.py."""
from collections import defaultdict

LAST = 6
VENUE = 5
H2H = 4


class Index:
    """Finished games by team, oldest first. Football team ids are ESPN's across every competition;
    an American sports id is only unique within its league, so those are keyed by league too."""

    def __init__(self, matches, stats=None, by_league=False, past=()):
        """`past` are older results (research/past_results.py): read for the meetings and nothing else,
        so a team's form and venue record stay on the collectors' games."""
        self.stats = stats or {}
        self.by_league = by_league
        self.games = defaultdict(list)
        self.met = defaultdict(dict)
        for m in sorted(matches, key=lambda m: m["date"]):
            if m.get("hs") is None or m.get("as") is None:
                continue
            self.games[self._key(m, m["hid"])].append(m)
            self.games[self._key(m, m["aid"])].append(m)
            self.met[self._pair(m)][m["id"]] = m
        for m in past:
            self.met[self._pair(m)].setdefault(m["id"], m)
        self.met = {k: sorted(v.values(), key=lambda m: m["date"]) for k, v in self.met.items()}

    def _pair(self, m):
        pair = frozenset((m["hid"], m["aid"]))
        return (m["league"], pair) if self.by_league else pair

    def meetings(self, m, n=None):
        """The two teams' last `n` games against each other before this one, any venue, newest last."""
        met = [x for x in self.met.get(self._pair(m), ()) if x["date"] < m["date"]]
        return met[-n:] if n else met

    def _key(self, m, team):
        return (m["league"], team) if self.by_league else team

    def before(self, league, team, kickoff):
        return [m for m in self.games.get((league, team) if self.by_league else team, ()) if m["date"] < kickoff]


def _mine(m, team):
    """(for, against, venue, opponent, this team's stats row, opponent's stats row) for one game."""
    home = m["hid"] == team
    return (m["hs"], m["as"], "h", m["away"]) if home else (m["as"], m["hs"], "a", m["home"])


def _avg(values):
    return round(sum(values) / len(values), 2) if values else None


def _totals(games, team, stats, goals=True):
    if not games:
        return None
    out = {"n": len(games), "gf": 0, "ga": 0, "w": 0, "d": 0, "l": 0, "cs": 0, "fts": 0}
    shots = {"sf": [], "sa": [], "tf": [], "ta": [], "pos": []}
    for m in games:
        f, a, venue, _ = _mine(m, team)
        out["gf"] += f; out["ga"] += a
        out["w" if f > a else "d" if f == a else "l"] += 1
        out["cs"] += a == 0; out["fts"] += f == 0
        row = stats.get(m["id"])
        if row:
            me, them = (row.get("home"), row.get("away")) if venue == "h" else (row.get("away"), row.get("home"))
            if me and them and me.get("shots") is not None and them.get("shots") is not None:
                shots["sf"].append(me["shots"]); shots["sa"].append(them["shots"])
                shots["tf"].append(me.get("on_target") or 0); shots["ta"].append(them.get("on_target") or 0)
                if me.get("possession") is not None: shots["pos"].append(me["possession"])
    out["gf"] = round(out["gf"] / len(games), 2); out["ga"] = round(out["ga"] / len(games), 2)
    if not goals:
        for k in ("d", "cs", "fts"): del out[k]
    if shots["sf"]:
        out["ns"] = len(shots["sf"])
        out |= {k: _avg(v) for k, v in shots.items() if v}
        if "pos" in out: out["pos"] = round(out["pos"])
    return out


def team(index, league, team_id, kickoff, venue):
    """One team's last games before kickoff, with its record at `venue` ("h" or "a")."""
    past = index.before(league, team_id, kickoff)
    if not past:
        return None
    last = past[-LAST:]
    out = _totals(last, team_id, index.stats, not index.by_league)
    out["last"] = [[m["date"][:10], *(lambda f, a, v, o: [o, v, f, a])(*_mine(m, team_id))] for m in reversed(last)]
    here = [m for m in past if _mine(m, team_id)[2] == venue][-VENUE:]
    if here:
        v = _totals(here, team_id, {}, not index.by_league)
        out["v"] = {k: v[k] for k in ("n", "w", "d", "l", "gf", "ga") if k in v}
    return out


def game(index, m):
    """The technical profile of one upcoming game: both teams and their recent meetings."""
    league, kickoff = m["league"], m["date"]
    home, away = team(index, league, m["hid"], kickoff, "h"), team(index, league, m["aid"], kickoff, "a")
    met = index.meetings(m, H2H)
    h2h = [[x["date"][:10], int(x["hid"] == m["hid"]), *((x["hs"], x["as"]) if x["hid"] == m["hid"] else (x["as"], x["hs"]))] for x in reversed(met)]
    if not home and not away:
        return None
    return {k: v for k, v in (("home", home), ("away", away), ("h2h", h2h)) if v}
