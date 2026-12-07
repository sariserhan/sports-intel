"""Older finished results, kept only so the page can show each game's last meetings.

The two collectors read this season and last, which is what the engines fit on. Two teams often
have not met that often in that time, so this file keeps scores from FIRST onward: results only,
no prices, no statistics. matchup.py reads it for the meetings line and for nothing else. Form,
tables and the engines never see these games, so adding them changes no chance on the page.

Each month is fetched once, after it has ended: a finished game's score does not change.
Written to past/football.json.gz and past/us.json.gz, both committed. Run it again (the
monthly refit does) to add the months that have ended since.

  python research/past_results.py            # fetch the missing months
"""
import gzip, json, os, sys, datetime as dt, concurrent.futures as cf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "engine"))
from collect import get, LEAGUES, CUPS, OTHER_LEAGUES, NATIONS  # noqa: E402

OUT = os.path.join(HERE, "past")
FIRST = "201901"
VERSION = 2            # 2: each game keeps its stadium
SITE = "https://site.api.espn.com/apis/site/v2/sports"
FOOTBALL = {lg: "soccer" for lg in LEAGUES + CUPS + OTHER_LEAGUES + NATIONS}
# The college leagues are read day by day with hundreds of teams; they are left out.
US = {"nba": "basketball", "wnba": "basketball", "nhl": "hockey", "nfl": "football", "cfl": "football",
      "ufl": "football", "mlb": "baseball"}


def months_to(last, first=FIRST):
    """Every month from `first` to `last` inclusive, as YYYYMM."""
    y, m = int(first[:4]), int(first[4:]); out = []
    while "%d%02d" % (y, m) <= last:
        out.append("%d%02d" % (y, m)); y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def ended(today=None):
    """The last month that has ended."""
    today = today or dt.date.today()
    first = today.replace(day=1) - dt.timedelta(days=1)
    return first.strftime("%Y%m")


def rows(events, league, us=False):
    """Finished games from one scoreboard: [id, date, league, home id, away id, home score, away score, stadium]."""
    out = []
    for e in events:
        st = e["status"]["type"]
        if not st.get("completed"):
            continue
        if us and (e.get("season") or {}).get("type") == 1:
            continue                                   # preseason
        c = {x["homeAway"]: x for x in e["competitions"][0]["competitors"]}
        try:
            hs, as_ = int(float(c["home"].get("score") or 0)), int(float(c["away"].get("score") or 0))
        except (TypeError, ValueError):
            continue
        venue = (e["competitions"][0].get("venue") or {}).get("fullName")
        out.append([e["id"], e["date"][:16], league, c["home"]["team"]["id"], c["away"]["team"]["id"], hs, as_, venue])
    return out


def month(args):
    league, sport, m = args
    d = get(f"{SITE}/{sport}/{league}/scoreboard?dates={m}&limit=1000")
    if d is None:
        return league, m, None                         # not stored: tried again next run
    return league, m, rows(d.get("events", []), league, sport != "soccer")


def path(kind):
    return os.path.join(OUT, f"{kind}.json.gz")


def load(kind):
    """{"version": VERSION, "months": {league: [YYYYMM fetched]}, "games": [[id, date, league, hid, aid, hs, as, stadium], ...]}.
    A file from an older version is read as empty, so every month is fetched again in the new shape."""
    try:
        with gzip.open(path(kind), "rt") as f:
            data = json.load(f)
    except FileNotFoundError:
        data = {}
    if data.get("version") != VERSION:
        return {"version": VERSION, "months": {}, "games": []}
    # On disk each stadium is written once, in "venues", and a game holds its place there.
    names = data.pop("venues", [])
    data["games"] = [g[:7] + [names[g[7]] if g[7] is not None else None] for g in data["games"]]
    return data


def games(kind):
    """The stored games as dicts in the collectors' shape, for matchup.Index."""
    return [{"id": i, "date": d, "league": lg, "hid": h, "aid": a, "hs": hs, "as": as_, "venue": v}
            for i, d, lg, h, a, hs, as_, v in load(kind)["games"]]


def packed(data):
    """The file's shape: each stadium once in "venues", a game holding its place there (or null)."""
    names = sorted({g[7] for g in data["games"] if g[7]})
    at = {n: i for i, n in enumerate(names)}
    return data | {"venues": names, "games": [g[:7] + [at.get(g[7])] for g in data["games"]]}


def update(kind, leagues, last=None):
    data = load(kind); last = last or ended()
    todo = [(lg, sport, m) for lg, sport in leagues.items() for m in months_to(last)
            if m not in set(data["months"].get(lg, ()))]
    have = {g[0] for g in data["games"]}; missed = 0
    with cf.ThreadPoolExecutor(8) as ex:
        for lg, m, got in ex.map(month, todo):
            if got is None:
                missed += 1; continue
            data["months"].setdefault(lg, []).append(m)
            for g in got:
                if g[0] not in have:
                    have.add(g[0]); data["games"].append(g)
    data["months"] = {lg: sorted(ms) for lg, ms in data["months"].items()}
    data["games"].sort(key=lambda g: g[1])
    os.makedirs(OUT, exist_ok=True)
    with gzip.open(path(kind), "wt") as f:
        json.dump(packed(data), f, separators=(",", ":"))
    print(f"{kind}: {len(todo) - missed} months fetched, {missed} did not load, {len(data['games'])} games stored")


if __name__ == "__main__":
    update("football", FOOTBALL)
    update("us", US)
