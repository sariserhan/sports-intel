"""Private NFL research cache. Keep only scores, prices and counts of pass outcomes."""

import datetime as dt
import json
import os
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile

import us_games
from nfl_units import boxscore

OUT = Path(__file__).resolve().parents[1] / "out" / "nfl"
FIRST = 2021
CACHE_VERSION = 2
THROWS = {
    "Pass Reception",
    "Pass Incompletion",
    "Passing Touchdown",
    "Pass Interception Return",
    "Interception Return Touchdown",
}
DEPTH = re.compile(r"\bpass (?:incomplete )?(short|deep)\b", re.IGNORECASE)


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", dir=path.parent, delete=False) as f:
        json.dump(data, f, allow_nan=False, separators=(",", ":"))
    os.replace(f.name, path)


def pass_outcome(play):
    """A passing success needs 50/70/100/100% of the yards to go, or a TD.

    Use only the recorded throw description for depth, never yards gained.
    In particular some scoring summaries omit depth. Sacks have no throw.
    """
    typ = (play.get("type") or {}).get("text", "")
    desc = play.get("text") or ""
    if play.get("isPenalty") or re.search(r"\b(?:penalty|no play|spike[ds]?)\b", desc, re.IGNORECASE):
        return None
    sack = typ.startswith("Sack")
    fumble = typ.startswith("Fumble Recovery") and re.search(r"\bpass\b", desc, re.IGNORECASE)
    if not (typ in THROWS or sack or fumble):
        return None
    start = play.get("start") or {}
    down, distance, zone = (start.get(k) for k in ("down", "distance", "yardsToEndzone"))
    if down not in (1, 2, 3, 4) or not distance or not zone or distance < 1 or not 1 <= zone <= 100:
        return None
    team = (start.get("team") or {}).get("id")
    if not team:
        return None
    depth = DEPTH.search(desc)
    band = depth[1].lower() if depth and not sack else "unknown"
    # Return yardage on an interception can exceed the distance needed.
    if sack or "Interception" in typ or typ in {"Pass Incompletion", "Fumble Recovery (Opponent)"}:
        success = False
    elif typ == "Passing Touchdown":
        success = True
    elif play.get("isTurnover"):
        success = False
    elif play.get("statYardage") is not None:
        success = 10 * play["statYardage"] >= (5, 7, 10, 10)[down - 1] * distance
    else:
        return None
    bucket = sum(distance > n for n in (3, 6, 10))
    return team, down, bucket, int(zone <= 20), band, int(success)


def aggregate(game, summary):
    """Each play counts once, attributed to the offense at the snap."""
    teams = {game["hid"], game["aid"]}
    counts = Counter()
    seen = set()
    drives = summary.get("drives") or {}
    for drive in [*(drives.get("previous") or []), drives.get("current") or {}]:
        for play in drive.get("plays") or []:
            if not play.get("id") or play["id"] in seen:
                continue
            seen.add(play["id"])
            row = pass_outcome(play)
            if row and row[0] in teams:
                counts[row] += 1
    return [list(key) + [n] for key, n in sorted(counts.items())]


def fetch_result(game):
    data = us_games.summary(game)
    if not data or str(data.get("header", {}).get("id")) != game["id"]:
        raise RuntimeError("NFL summary missing or mismatched for " + game["id"])
    plays = aggregate(game, data)
    teams = [game["hid"], game["aid"]]
    if {p[0] for p in plays} != set(teams):
        raise RuntimeError("Incomplete NFL summary for " + game["id"])
    return {"teams": teams, "plays": plays, "odds": moneylines(data), "units": boxscore(game, data)}


def moneylines(summary):
    prices = us_games.prices(summary)
    return {k: prices[k] for k in ("H", "A")} if prices else None


def schedule(today):
    # An ESPN month includes some early-UTC games from the following month.
    games = {}
    until = today + dt.timedelta(days=8)
    for year in range(FIRST, until.year + 1):
        for month in (1, 2, 9, 10, 11, 12):
            start = dt.date(year, month, 1)
            if start < dt.date(FIRST, 9, 1) or start > until:
                continue
            for game in us_games.scoreboard(("nfl", start.strftime("%Y%m"))):
                if (
                    game["season"] >= FIRST
                    and game["stage"] in {"regular-season", "post-season"}
                    and game["home"] not in {"AFC", "NFC", "TBD"}
                    and game["away"] not in {"AFC", "NFC", "TBD"}
                ):
                    games[game["id"]] = game
    return sorted(games.values(), key=lambda g: g["date"])


def refresh(root=OUT):
    """Use the existing US collector. Save progress so a retry only fetches missing games."""
    path = root / "results.json"
    cache = json.loads(path.read_text()) if path.exists() else {"version": CACHE_VERSION, "games": {}}
    if cache["version"] != CACHE_VERSION:
        raise ValueError("Incompatible NFL pass cache")
    results = cache["games"]
    games = schedule(dt.datetime.now(dt.UTC).date())
    need = [
        g
        for g in games
        if g["done"]
        and ("units" not in results.get(g["id"], {}) or results[g["id"]]["teams"] != [g["hid"], g["aid"]])
    ]
    print(f"{len(games)} NFL fixtures, {len(need)} new summaries", flush=True)
    with ThreadPoolExecutor(4) as pool:
        try:
            for i, (game, result) in enumerate(zip(need, pool.map(fetch_result, need)), 1):
                prior = results.get(game["id"])
                if prior and prior["teams"] == result["teams"]:
                    # Upgrade only the new fields, preserving the original counts and prices.
                    prior["units"] = result["units"]
                else:
                    results[game["id"]] = result
                if i % 100 == 0:
                    print(i, "summaries collected", flush=True)
                    write_json(path, cache)
        finally:
            write_json(path, cache)
    write_json(root / "schedule.json", {"observed": dt.datetime.now(dt.UTC).isoformat(), "games": games})


if __name__ == "__main__":
    refresh()
