"""Do favourites win as often as their price says, and do the page's history lines tell us more?

Three tests on every finished game with a DraftKings price in both collectors (football: the
fitting leagues, the only ones priced after the fact; the American sports: every league). The
favourite is the likelier winner by the margin-free price; its chance is that price's.

  1. Meetings: does a favourite that has not beaten this opponent in their recent meetings (or
     beat them every time) win less (or more) often than its price says?
  2. Leagues: in which leagues do favourites, and the 70%+ ones on the Surest winners list,
     win more or less often than priced?
  3. Record against sides like this opponent: the favourite's record at this venue, since 2019,
     against sides taking about the same share of points as this opponent does now. Does a
     record better (or worse) than the price say anything the price does not?

Every history line is built only from games before the kickoff it is tested on. Each finding is
checked in both halves of the games (earlier and later) apart: a group is called more or less
reliable only when the whole is at least Z_LEAGUE (leagues: many are tested at once, so a lucky
one is likely at 2) or Z_GROUP standard errors from its price, and both halves lean the same way.

Writes reliability.json, which the page reads, and prints a report.

  python research/reliability.py
"""
import bisect, datetime as dt, json, math, os, sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "engine"))
import matchup, past_results  # noqa: E402
from matchup import Strength, SIMILAR, SIMILAR_MIN, SINCE, SHARE_GAMES  # noqa: E402
from markets import fair_pair, fair_three  # noqa: E402
from collect import LEAGUES as FOOTBALL_LEAGUES, OTHER_LEAGUES  # noqa: E402

LEAGUE_FORM = set(FOOTBALL_LEAGUES + OTHER_LEAGUES)   # football games that count for a side's strength
SURE = 0.70
Z_LEAGUE = 2.5
Z_GROUP = 2.0
OUT = os.path.join(ROOT, "reliability.json")


def load():
    """(soccer games, US games, football prices, US prices) with the older results added."""
    eng = lambda f: json.load(open(os.path.join(ROOT, "engine", f)))
    mul = lambda f: json.load(open(os.path.join(ROOT, "multi", f)))
    return eng("matches.json"), mul("games.json"), eng("odds.json"), mul("odds.json")


def merge(current, past):
    """The collectors' games and the older ones, each game once."""
    seen = {m["id"] for m in current}
    return current + [m for m in past if m["id"] not in seen]


def favourites(games, odds, soccer):
    """One row per finished priced game: the favourite, its chance by the closing and the
    opening price, and whether it won (a football winner settles on 90 minutes)."""
    out = []
    for m in games:
        o = odds.get(m["id"])
        if m.get("hs") is None or not o:
            continue
        try:
            if soccer:
                ph, _, pa = fair_three(o)
            else:
                ph, pa = fair_pair(o["H"], o["A"])
        except (KeyError, ZeroDivisionError, TypeError):
            continue
        side = "home" if ph >= pa else "away"
        p = max(ph, pa)
        op = (o.get("open") or {})
        p_open = None
        try:
            if soccer and all(op.get(k) for k in "HDA"):
                q = fair_three(op); p_open = q[0] if side == "home" else q[2]
            elif not soccer and op.get("H") and op.get("A"):
                q = fair_pair(op["H"], op["A"]); p_open = q[0] if side == "home" else q[1]
        except ZeroDivisionError:
            pass
        f, a = (m["hs"], m["as"]) if side == "home" else (m["as"], m["hs"])
        if soccer and m.get("finish") in ("AET", "FT-Pens"):
            won = 0
        elif f == a and not soccer:
            continue                                   # a push
        else:
            won = int(f > a)
        out.append({"m": m, "side": side, "p": p, "p_open": p_open, "won": won})
    return out


def tally(rows, key="p"):
    """n, chance summed, won, the gap won minus priced per game, and its z."""
    rows = [r for r in rows if r.get(key) is not None]
    n = len(rows)
    if not n:
        return {"n": 0}
    exp = sum(r[key] for r in rows); var = sum(r[key] * (1 - r[key]) for r in rows); won = sum(r["won"] for r in rows)
    return {"n": n, "priced": round(exp / n, 4), "won": round(won / n, 4), "wins": won,
            "z": round((won - exp) / math.sqrt(var), 2) if var else 0.0}


def verdict(rows, z_need, min_n=60):
    """The tally, the two halves by date, and "more", "less" or "as priced"."""
    rows = sorted(rows, key=lambda r: r["m"]["date"])
    t = tally(rows)
    if t["n"] < min_n:
        return t | {"verdict": "too few"}
    half = len(rows) // 2
    a, b = tally(rows[:half]), tally(rows[half:])
    t["halves"] = [a, b]
    same = (a["z"] > 0 and b["z"] > 0) or (a["z"] < 0 and b["z"] < 0)
    t["verdict"] = ("more" if t["z"] > 0 else "less") if abs(t["z"]) >= z_need and same else "as priced"
    t["open"] = tally(rows, "p_open")
    return t


def run():
    fm, um, fo, uo = load()
    fall, uall = merge(fm, past_results.games("football")), merge(um, past_results.games("us"))
    report = {"built": dt.datetime.now(dt.timezone.utc).isoformat(timespec="minutes"),
              "rules": {"share_games": SHARE_GAMES, "similar": SIMILAR, "similar_min": SIMILAR_MIN, "since": SINCE,
                        "sure": SURE, "z_league": Z_LEAGUE, "z_group": Z_GROUP},
              "leagues": {}, "meetings": {}, "similar": {}}
    rows_all = []
    for soccer, cur, every, odds in ((True, fm, fall, fo), (False, um, uall, uo)):
        sport = lambda m: "soccer" if soccer else m["sport"]
        rows = favourites(cur, odds, soccer)
        ix = matchup.Index(cur, by_league=not soccer, past=every)
        st = Strength(every, soccer, LEAGUE_FORM if soccer else None)
        for r in rows:
            m = r["m"]
            met = ix.meetings(m, matchup.H2H)
            fav = m["hid"] if r["side"] == "home" else m["aid"]
            r["met_n"] = len(met)
            r["met_w"] = sum(1 for x in met if (x["hs"] > x["as"]) == (x["hid"] == fav) and x["hs"] != x["as"])
            r["sim"] = st.similar(m, r["side"])
            r["sport"] = sport(m)
        by = defaultdict(list)
        for r in rows: by[f"{r['sport']}/{r['m']['league']}"].append(r)
        for k, rs in sorted(by.items()):
            report["leagues"][k] = {"all": verdict(rs, Z_LEAGUE), "sure": verdict([r for r in rs if r["p"] >= SURE], Z_LEAGUE, 40)}
        rows_all += rows

    # 1. Meetings: three or four on record, and the favourite won none, or all of them.
    for sport, pick in (("soccer", lambda r: r["sport"] == "soccer"), ("us", lambda r: r["sport"] != "soccer")):
        rs = [r for r in rows_all if pick(r) and r["met_n"] >= 3]
        report["meetings"][sport] = {
            "won_none": verdict([r for r in rs if r["met_w"] == 0], Z_GROUP, 30),
            "won_all": verdict([r for r in rs if r["met_w"] == r["met_n"]], Z_GROUP, 30),
            "others": verdict([r for r in rs if 0 < r["met_w"] < r["met_n"]], Z_GROUP, 30)}

    # 3. Record against sides like this opponent, against the price.
    for sport, pick in (("soccer", lambda r: r["sport"] == "soccer"), ("us", lambda r: r["sport"] != "soccer")):
        rs = [r for r in rows_all if pick(r) and r["sim"] and r["sim"]["n"] >= SIMILAR_MIN]
        rate = lambda r: r["sim"]["w"] / r["sim"]["n"]
        report["similar"][sport] = {
            "better": verdict([r for r in rs if rate(r) - r["p"] >= 0.10], Z_GROUP, 30),
            "close": verdict([r for r in rs if abs(rate(r) - r["p"]) < 0.10], Z_GROUP, 30),
            "worse": verdict([r for r in rs if rate(r) - r["p"] <= -0.10], Z_GROUP, 30)}
    return report


def text(rep):
    """The report as lines."""
    f = lambda t: (f"{t['n']:>5} games, priced {t['priced']:.1%}, won {t['won']:.1%}, z {t['z']:+.2f}" if t.get("n") else "    0 games")
    out = ["Leagues (favourites; 70%+ ones)"]
    for k, v in rep["leagues"].items():
        out.append(f"  {k:32} {f(v['all'])}  {v['all'].get('verdict',''):9} | 70%+: {f(v['sure'])} {v['sure'].get('verdict','')}")
    for name in ("meetings", "similar"):
        out.append(name.capitalize())
        for sport, groups in rep[name].items():
            for g, v in groups.items():
                out.append(f"  {sport:7} {g:9} {f(v)}  {v.get('verdict','')}" + (f"  halves z {v['halves'][0]['z']:+.2f} {v['halves'][1]['z']:+.2f}" if v.get("halves") else ""))
    return "\n".join(out)


if __name__ == "__main__":
    rep = run()
    with open(OUT, "w") as fh:
        json.dump(rep, fh, indent=1)
    print(text(rep))
