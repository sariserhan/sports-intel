"""Pregame quarterback workload, team pass protection and defensive pass rush."""

import re
from collections import Counter, defaultdict, deque
from datetime import datetime, timedelta


def parse_total(values, label, separator=None):
    text = str(values.get(label, ""))
    if separator is not None:
        parts = text.split(separator, 1)
        if len(parts) != 2:
            return None
        text = parts[-1] if separator == "/" else parts[0]
    return int(text) if text.isdecimal() else None


def boxscore(game, summary):
    """Keep aggregate counts and passer IDs. Never use historical injury lists."""
    out = {}
    for item in summary.get("boxscore", {}).get("players", []):
        team = item["team"]["id"]
        if team not in {game["hid"], game["aid"]} or team in out:
            raise ValueError("Mismatched NFL box score")
        categories = {c["name"]: c for c in item["statistics"]}
        passing = categories.get("passing", {})
        defense = categories.get("defensive", {})

        def totals(c):
            return dict(zip(c.get("labels", []), c.get("totals", [])))

        plays = totals(passing)
        attempts = parse_total(plays, "C/ATT", "/")
        by_passer = Counter()
        for row in passing.get("athletes", []):
            fields = dict(zip(passing["labels"], row.get("stats", [])))
            n = parse_total(fields, "C/ATT", "/")
            pid = (row.get("athlete") or {}).get("id")
            if pid and n:
                by_passer[str(pid)] += n
        out[team] = {
            "attempts": attempts,
            "sacks_allowed": parse_total(plays, "SACKS", "-"),
            "hits_made": parse_total(totals(defense), "QB HTS"),
            "passers": dict(by_passer) if attempts and sum(by_passer.values()) == attempts else None,
        }
    if set(out) != {game["hid"], game["aid"]}:
        raise ValueError(f"Missing NFL team box score for {game['id']}")
    return out


# Keep the individual tests alongside an identical Elo and passing comparison.
PROTECTION = ["sacks_allowed", "hits_allowed"]
RUSH = ["sacks_made", "hits_made"]
UNIT_MODELS = {
    "elo": ["elo"],
    "context": ["elo", "context"],
    "quarterback": ["elo", "lead_share"],
    "protection": ["elo", *PROTECTION],
    "rush": ["elo", *RUSH],
    "units": ["elo", "lead_share", *PROTECTION, *RUSH],
    "combined": ["elo", "context", "lead_share", *PROTECTION, *RUSH],
}
WORKLOAD_GAMES = 4


class UnitHistory:
    """Current season only. Normalize protection and rush by the correct offense's volume."""

    def __init__(self):
        self.workload = defaultdict(lambda: deque(maxlen=WORKLOAD_GAMES))
        self.allowed = defaultdict(Counter)
        self.made = defaultdict(Counter)
        self.league = Counter()

    def record(self, game, units):
        home, away = game["hid"], game["aid"]
        if set(units) != {home, away}:
            raise ValueError("Mismatched NFL unit totals")
        for team, other in ((home, away), (away, home)):
            side = units[team]
            self.workload[team].append((game["date"], side["passers"]))
            attempts, sacks = side["attempts"], side["sacks_allowed"]
            hits = units[other]["hits_made"]
            if None in (attempts, sacks, hits) or attempts + sacks == 0:
                continue
            obs = {"dropbacks": attempts + sacks, "hits": hits, "sacks": sacks, "games": 1}
            self.allowed[team].update(obs)
            self.made[other].update(obs)
            self.league.update(obs)

    def team(self, team):
        history = self.workload[team]
        if len(history) < 3 or not all(passers for _, passers in history):
            return None
        totals = Counter()
        for _, passers in history:
            totals.update(passers)
        leaders = totals.most_common(2)
        if len(leaders) == 2 and leaders[0][1] == leaders[1][1]:
            return None
        player, attempts = leaders[0]
        last_date, last = history[-1]
        share = attempts / totals.total()
        recent = last.get(player, 0) / sum(last.values())
        detail = {
            "passer_id": player,
            "recent_share": recent,
            "window_share": share,
            "lead_share": (share + recent) / 2,
            "last_game": last_date,
        }
        for role, counts in (("allowed", self.allowed[team]), ("made", self.made[team])):
            if counts["games"] < 3:
                return None
            detail[role + "_plays"] = counts["dropbacks"]
            for event in ("hits", "sacks"):
                avg = self.league[event] / self.league["dropbacks"]
                detail[event + "_league"] = avg
                detail[event + "_" + role] = (counts[event] + 100 * avg) / (counts["dropbacks"] + 100)
        return detail

    def matchup(self, home, away):
        h, a = self.team(home), self.team(away)
        if not h or not a:
            return {}
        return {
            "units_detail": {"home": h, "away": a},
            **{name: h[name] - a[name] for name in ("lead_share", *PROTECTION, *RUSH)},
        }


def eligible(batch):
    return [r for r in batch if "units_detail" in r[1]]


def player_id(athlete):
    """The full league status feed sometimes identifies the athlete only in profile URLs."""
    ids = {str(athlete["id"])} if athlete.get("id") else set()
    for link in athlete.get("links") or []:
        match = re.search(r"/nfl/player/(?:[a-z]+/)?_/id/(\d+)(?:/|$)", link.get("href") or "")
        if match:
            ids.add(match[1])
    return ids.pop() if len(ids) == 1 else None


def timestamp(text):
    try:
        parsed = datetime.fromisoformat(text)
        return parsed if parsed.tzinfo else None
    except (TypeError, ValueError):
        return None


def next_games(games, now):
    upcoming = {}
    for game in sorted(games, key=lambda g: g["date"]):
        if not game["done"] and (game["state"] == "in" or timestamp(game["date"]) > now):
            for team in (game["hid"], game["aid"]):
                upcoming.setdefault(team, game["id"])
    return upcoming


def availability(feed, game, detail, observed, upcoming):
    """Only use a current, dated listing for the exact team and prior passing leader.

    A missing listing is unknown. Questionable and Doubtful remain separate from Out.
    No diagnosis, narratives or historical injury data are stored.
    """
    stamp = timestamp((feed or {}).get("timestamp"))
    kickoff = timestamp(game["date"])
    if (
        not stamp
        or not kickoff
        or observed >= kickoff
        or not timedelta() <= observed - stamp < timedelta(hours=6)
        or (feed.get("season") or {}).get("year") != game["season"]
    ):
        return None
    by_team = {t["id"]: t for t in feed.get("injuries") or [] if t.get("id")}
    statuses = {}
    for side, team in (("home", game["hid"]), ("away", game["aid"])):
        statuses[side] = None
        if upcoming.get(team) != game["id"]:
            continue
        previous = detail[side]
        since = max(timestamp(previous["last_game"]) + timedelta(hours=6), observed - timedelta(days=7))
        reports = []
        for item in by_team.get(team, {}).get("injuries") or []:
            athlete = item.get("athlete") or {}
            published = timestamp(item.get("date"))
            if (
                not published
                or not since <= published <= stamp
                or (athlete.get("team") or {}).get("id") != team
                or (athlete.get("position") or {}).get("abbreviation") != "QB"
                or player_id(athlete) != previous["passer_id"]
                or not item.get("status")
            ):
                continue
            reports.append((published, item["status"]))
        if reports:
            latest = max(t for t, _ in reports)
            matches = {label for t, label in reports if t == latest}
            if len(matches) == 1:
                statuses[side] = {"status": matches.pop(), "published": latest.isoformat()}
    return {"source_time": stamp.isoformat(), "observed": observed.isoformat(), **statuses}


def projected_share(detail, status):
    if (status or {}).get("status") in {"Out", "Injured Reserve"}:
        return 0.0
    return detail["lead_share"]
