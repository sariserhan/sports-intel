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
  h2h [date, current home team hosted (1) or not (0), current home team's goals, current away team's goals, stadium when known],
  the last four meetings newest first, from the collectors' games and the older ones in research/past_results.py;
  sim {"home"|"away": {w, d, l, n, share}}: the side's record at this venue since 2019 against sides
  whose share of the points then was within ten points of the opponent's share now (share).
research/reliability.py found neither the meetings nor that record told more than the price (7 Dec 2026)."""
import bisect
from collections import defaultdict

LAST = 6
VENUE = 5
H2H = 4
SHARE_GAMES = 20       # a side's strength: its share of the points in its last 20 league games
SHARE_MIN = 5
SIMILAR = 0.10         # "sides like this opponent": a share within 10 points of the opponent's now
SIMILAR_MIN = 10       # games needed before a record is shown
SINCE = "2019-01-01"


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
            if m.get("hs") is not None and m.get("as") is not None:
                have = self.met[self._pair(m)].setdefault(m["id"], m)
                if have is not m and not have.get("venue") and m.get("venue"):
                    self.met[self._pair(m)][m["id"]] = have | {"venue": m["venue"]}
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


def _points(f, a, soccer):
    """A game's points share for one side: 1, 1/3 for a football draw, 0 (a US tie is a half)."""
    return 1.0 if f > a else 0.0 if f < a else (1 / 3 if soccer else 0.5)


class Strength:
    """Each side's league games in order, with the opponent's share at the time, so a side's
    strength and its record against sides like an opponent can be read as of any kickoff."""

    def __init__(self, games, soccer, leagues=None):
        """`leagues`: for football, the competitions whose games count (league games, not cups)."""
        self.soccer = soccer
        self.form = defaultdict(list)      # team -> [(date, points share)] of league games
        self.dates = defaultdict(list)
        self.record = defaultdict(list)    # (team, venue) -> [(date, opponent share then, f, a)]
        for m in sorted(games, key=lambda m: m["date"]):
            if m.get("hs") is None or (leagues is not None and m["league"] not in leagues):
                continue
            h, a = self.key(m, m["hid"]), self.key(m, m["aid"])
            sh, sa = self.share(h, m["date"]), self.share(a, m["date"])
            if m["date"] >= SINCE:
                if sa is not None: self.record[(h, "h")].append((m["date"], sa, m["hs"], m["as"]))
                if sh is not None: self.record[(a, "a")].append((m["date"], sh, m["as"], m["hs"]))
            for t, f, g in ((h, m["hs"], m["as"]), (a, m["as"], m["hs"])):
                self.form[t].append(_points(f, g, soccer)); self.dates[t].append(m["date"])

    def key(self, m, team):
        return team if self.soccer else (m["league"], team)

    def share(self, team, date):
        """The side's share of the points in its last SHARE_GAMES league games before `date`."""
        i = bisect.bisect_left(self.dates[team], date)
        last = self.form[team][max(0, i - SHARE_GAMES):i]
        return sum(last) / len(last) if len(last) >= SHARE_MIN else None

    def similar(self, m, side, date=None):
        """(won, drawn, lost) at this venue since SINCE against sides whose share then was within
        SIMILAR of the opponent's share now, and that share; None when it cannot be read."""
        date = date or m["date"]
        me, them = (m["hid"], m["aid"]) if side == "home" else (m["aid"], m["hid"])
        s = self.share(self.key(m, them), date)
        if s is None:
            return None
        w = d = l = 0
        for when, opp, f, a in self.record[(self.key(m, me), "h" if side == "home" else "a")]:
            if when >= date: break
            if abs(opp - s) <= SIMILAR:
                w, d, l = (w + 1, d, l) if f > a else (w, d + 1, l) if f == a else (w, d, l + 1)
        return {"w": w, "d": d, "l": l, "n": w + d + l, "share": round(s, 3)}


def game(index, m, strength=None):
    """The technical profile of one upcoming game: both teams and their recent meetings."""
    league, kickoff = m["league"], m["date"]
    home, away = team(index, league, m["hid"], kickoff, "h"), team(index, league, m["aid"], kickoff, "a")
    met = index.meetings(m, H2H)
    h2h = [[x["date"][:10], int(x["hid"] == m["hid"]), *((x["hs"], x["as"]) if x["hid"] == m["hid"] else (x["as"], x["hs"]))]
           + ([x["venue"]] if x.get("venue") else []) for x in reversed(met)]
    if not home and not away:
        return None
    # Each side's record at this venue against sides like the opponent (Strength.similar).
    sim = {s: x for s in ("home", "away") if strength and (x := strength.similar(m, s)) and x["n"] >= SIMILAR_MIN}
    return {k: v for k, v in (("home", home), ("away", away), ("h2h", h2h), ("sim", sim)) if v}
