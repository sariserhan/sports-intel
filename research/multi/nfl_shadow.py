"""Issue and score private NFL passing and win forecasts independently of live picks."""

import datetime as dt
import json
from collections import Counter

import us_games
from nfl_context import DELAY, day, predict, rows
from nfl_data import OUT, moneylines, refresh, write_json
from nfl_evaluate import actual_passing, load, market, report
from nfl_units import UNIT_MODELS, availability, eligible, next_games, projected_share
from us_analyst import fit_predict

VERSION = "nfl-passing-1"
UNIT_VERSION = "nfl-units-1"


def key(row):
    kickoff = row["kickoff"] if "kickoff" in row else row["date"]
    return "|".join((row["id"], kickoff, row["hid"], row["aid"]))


def scheduled(game, now):
    kickoff = dt.datetime.fromisoformat(game["date"])
    return (
        game["state"] == "pre"
        and not game["done"]
        and game["hs"] is None
        and game["as"] is None
        and now.date() < kickoff.date()
        and kickoff <= now + dt.timedelta(days=8)
    )


def pregame_summary(game):
    """Only price the exact pregame fixture. Missing prices stay missing."""
    summary = us_games.summary(game)
    header = (summary or {}).get("header") or {}
    event = (header.get("competitions") or [{}])[0]
    teams = {v["homeAway"]: v["team"]["id"] for v in event.get("competitors", [])}
    if (
        str(header.get("id")) != game["id"]
        or event.get("date") != game["date"]
        or (event.get("status") or {}).get("type", {}).get("state") != "pre"
        or teams.get("home") != game["hid"]
        or teams.get("away") != game["aid"]
    ):
        return None
    return summary


def benchmark(game):
    return market(moneylines(pregame_summary(game)))


def batches(games, results, now):
    if any(
        g["done"] and (g["state"] != "post" or dt.datetime.fromisoformat(g["date"]) >= now) for g in games
    ):
        raise ValueError("Final score on an unfinished or future NFL game")
    batch = rows([g for g in games if g["done"] or scheduled(g, now)], results)
    train = [r for r in batch if r[2] is not None and day(r[0]) + DELAY <= now.date().replace(day=1)]
    test = [r for r in batch if r[2] is None]
    return train, test


def upcoming(games, results, now):
    train, test = batches(games, results, now)
    forecasts = predict(train, test)
    for row, (game, features, _) in zip(forecasts, test):
        row["detail"] = features["detail"]
        yield game, row


def issue(ledger, candidates, observed, price=benchmark, clock=lambda: dt.datetime.now(dt.UTC)):
    """Record the first forecast only, with a clock check after inference and pricing."""
    for game, row in candidates:
        if key(row) in ledger or not scheduled(game, clock()):
            continue
        # A paired moneyline and spread must retain their common quote time.
        q = price(game) if price is not None else row["market"]
        now = clock()
        if not scheduled(game, now):
            continue
        if not dt.timedelta() <= now - observed < dt.timedelta(hours=1):
            raise ValueError("Stale or future NFL snapshot")
        if now.date() != observed.date():
            continue
        ledger[key(row)] = dict(row, market=q, observed=observed.isoformat(), issued=now.isoformat())


def settle(ledger, games, results, now):
    """Recompute outcomes separately so no result or later line can change an issued forecast."""
    by_id = {g["id"]: g for g in games}
    status = Counter()
    scored = []
    for row in ledger.values():
        g = by_id.get(row["id"])
        kickoff = dt.datetime.fromisoformat(row["kickoff"])
        issued = dt.datetime.fromisoformat(row["issued"])
        if not dt.datetime.fromisoformat(row["observed"]) <= issued <= now or issued.date() >= kickoff.date():
            raise ValueError("Invalid NFL forecast times")
        if listing := row.get("availability"):
            fetched = dt.datetime.fromisoformat(listing["observed"])
            source = dt.datetime.fromisoformat(listing["source_time"])
            if not source <= fetched <= issued or any(
                listing[side] and dt.datetime.fromisoformat(listing[side]["published"]) > source
                for side in ("home", "away")
            ):
                raise ValueError("Invalid quarterback availability times")
        if not g or (g["date"], g["hid"], g["aid"]) != (row["kickoff"], row["hid"], row["aid"]):
            status["unmatched"] += 1
        elif kickoff >= now or not g["done"] or g["state"] != "post":
            status["pending"] += 1
        elif g["hs"] == g["as"]:
            status["tied"] += 1
        else:
            status["settled"] += 1
            settled = dict(row, won=int(g["hs"] > g["as"]))
            if results is not None:
                settled["actual_passing"] = actual_passing(row, results[g["id"]])
            scored.append(settled)
    return dict(status), scored


def summary(records, metrics, status, now):
    lines = [
        "# SportIntel NFL passing forecasts",
        "",
        f"Private forecasts as of {now:%Y-%m-%d %H:%M} UTC. Picks and published probabilities are unchanged.",
        "",
        (
            "A successful passing play gains at least 50% of the yards needed on first down, "
            "70% on second, or converts on third or fourth down. Sacks count as failures. "
            "The last two columns estimate the home team's chance of winning."
        ),
        "",
        "| Kickoff UTC | Away | Away pass success | Home | Home pass success | Elo | Elo + passing |",
        "|---|---|---:|---|---:|---:|---:|",
    ]
    for r in sorted(records, key=lambda r: r["kickoff"]):
        p = r["passing"]
        lines.append(
            f"| {r['kickoff'][:16].replace('T', ' ')} | {r['away']} | {p['away']['context']:.1%} "
            f"| {r['home']} | {p['home']['context']:.1%} | {r['elo']:.1%} | {r['context']:.1%} |"
        )
    lines.extend(
        [
            "",
            "## Forward record",
            "",
            ", ".join(f"{n} {k}" for k, n in status.items()) or "No forecasts issued.",
        ]
    )
    if metrics["all"]["n"]:
        s = metrics["all"]["scores"]
        p = metrics["passing"]["mae"]
        lines.extend(
            [
                "",
                (
                    f"Winner log loss was {s['elo']['log_loss']:.4f} for Elo and "
                    f"{s['context']['log_loss']:.4f} for Elo with passing. "
                    f"Passing success error averaged {100 * p['league']:.2f} percentage points for league average, "
                    f"{100 * p['raw']:.2f} for the raw matchup and {100 * p['context']:.2f} with context."
                ),
            ]
        )
    priced = metrics["priced"]
    if priced["n"]:
        scores = priced["scores"]
        lines.extend(
            [
                "",
                (
                    f"On {priced['n']} games priced at issue, log loss was "
                    f"{scores['market']['log_loss']:.4f} for the market, "
                    f"{scores['elo']['log_loss']:.4f} for Elo and "
                    f"{scores['context']['log_loss']:.4f} for Elo with passing."
                ),
            ]
        )
    return "\n".join(lines) + "\n"


def unit_candidates(train, test, feed, observed, next_by_team):
    """Score reported availability separately so continuity remains a paired control."""
    train, test = eligible(train), eligible(test)
    forecasts = predict(train, test, UNIT_MODELS)
    if not forecasts:
        return
    adjusted = []
    for row, (game, features, _) in zip(forecasts, test, strict=True):
        detail = row["units_detail"]
        status = availability(feed, game, detail, observed, next_by_team)
        row["availability"] = status
        loads = {side: projected_share(detail[side], (status or {}).get(side)) for side in ("home", "away")}
        adjusted.append((game, dict(features, lead_share=loads["home"] - loads["away"]), None))
    p = fit_predict(train, adjusted, UNIT_MODELS["combined"])
    for row, (game, _, _), q in zip(forecasts, test, p, strict=True):
        row["reported"] = float(q)
        yield game, row


def coverage(records):
    counts = Counter(
        ((r["availability"] or {}).get(side) or {}).get("status", "Unknown")
        for r in records
        for side in ("home", "away")
    )
    return {
        "statuses": dict(counts),
        "known": 2 * len(records) - counts["Unknown"],
        "adjusted_games": sum(abs(r["combined"] - r["reported"]) > 1e-9 for r in records),
    }


def unit_summary(records, latest):
    seen = coverage(records)
    lines = [
        "## Quarterbacks, pass protection and pressure",
        "",
        (
            "The table uses the latest pregame snapshot. The quarterback is the team's passing attempts leader "
            "over its last four games, or three early in the season. A dash means no usable report. "
            "Sacks and hits are separate estimates per 100 passing opportunities. "
            "Only Out or Injured Reserve changes the workload assumption. "
            "The last column shows the experimental home win estimate."
        ),
        "",
        (
            f"ESPN supplied a recent status for {seen['known']} of {2 * len(records)} passing leaders. "
            f"The availability adjustment changed {seen['adjusted_games']} of {len(records)} win forecasts."
        ),
        "",
        "| Matchup | Away QB | Home QB | Sacks away / home | Hits away / home | Home win |",
        "|---|---|---|---:|---:|---:|",
    ]
    for r in records:
        details = r["units_detail"]
        reports = r["availability"] or {}

        def status(side, reports=reports):
            return (reports.get(side) or {}).get("status", "—")

        def pair(kind, details=details):
            return " / ".join(
                f"{50 * (details[team][kind + '_allowed'] + details[opp][kind + '_made']):.1f}"
                for team, opp in (("away", "home"), ("home", "away"))
            )

        lines.append(
            f"| {r['away']} at {r['home']} | {status('away')} | {status('home')} | "
            f"{pair('sacks')} | {pair('hits')} | {r['reported']:.1%} |"
        )
    panel = latest["metrics"]["all"]
    if panel["n"]:
        scores = panel["scores"]
        lines.extend(
            [
                "",
                (
                    f"Across {panel['n']} decisions, log loss was {scores['elo']['log_loss']:.4f} for Elo, "
                    f"{scores['combined']['log_loss']:.4f} for the combined model and "
                    f"{scores['reported']['log_loss']:.4f} after availability reports."
                ),
            ]
        )
    return "\n".join(lines) + "\n"


def unit_run(games, results, observed, root=OUT):
    """Keep the first snapshot per fixture per UTC date. Count each fixture once per panel."""
    path = root / "units-ledger.json"
    state = json.loads(path.read_text()) if path.exists() else {"version": UNIT_VERSION, "days": {}}
    if state["version"] != UNIT_VERSION:
        raise ValueError("Incompatible NFL unit ledger")
    days = state["days"]
    today = days.setdefault(observed.date().isoformat(), {})
    previous = len(today)
    train, test = batches(games, results, observed)
    missing = [r for r in test if key(r[0]) not in today]
    if missing:
        feed = us_games.get(f"{us_games.SITE}/football/nfl/injuries")
        at = dt.datetime.now(dt.UTC)
        snapshots = unit_candidates(train, missing, feed, at, next_games(games, at))
        issue(today, snapshots, observed)
    now = dt.datetime.now(dt.UTC)
    first, latest = {}, {}
    for date in sorted(days):
        for fixture, row in days[date].items():
            if key(row) != fixture or row["issued"][:10] != date:
                raise ValueError("Invalid NFL snapshot identity or issue date")
            first.setdefault(fixture, row)
            latest[fixture] = row

    def compare(ledger):
        status, scored = settle(ledger, games, results, now)
        metrics = report(scored, [*UNIT_MODELS, "reported"], "reported", results)
        return {"status": status, "metrics": metrics, "settled_coverage": coverage(scored)}

    live = [
        latest[key(g)]
        for g in games
        if g["state"] == "pre" and key(g) in latest and dt.datetime.fromisoformat(g["date"]) > now
    ]
    output = {
        "version": UNIT_VERSION,
        "mode": "forward_shadow",
        "as_of": now.isoformat(),
        "first": compare(first),
        "latest": compare(latest),
        "coverage": coverage(live),
        "games": live,
    }
    if not path.exists() or len(today) > previous:
        write_json(path, state)
    write_json(root / "units-forward.json", output)
    print(f"NFL quarterback and line comparisons for {len(live)} games")
    return unit_summary(live, output["latest"])


def main():
    refresh()
    games, results, observed = load()
    path = OUT / "ledger.json"
    state = json.loads(path.read_text()) if path.exists() else {"version": VERSION, "forecasts": {}}
    if state["version"] != VERSION:
        raise ValueError("Incompatible NFL forecast ledger")
    ledger = state["forecasts"]
    previous = len(ledger)
    issue(ledger, upcoming(games, results, observed), observed)
    now = dt.datetime.now(dt.UTC)
    status, settled = settle(ledger, games, results, now)
    if not path.exists() or len(ledger) > previous:
        write_json(path, state)
    metrics = report(settled)
    live = {key(g) for g in games if g["state"] == "pre" and dt.datetime.fromisoformat(g["date"]) > now}
    current = [row for k, row in ledger.items() if k in live]
    write_json(
        OUT / "forward.json",
        {
            "version": VERSION,
            "mode": "forward_shadow",
            "as_of": now.isoformat(),
            "games": current,
            "status": status,
            "metrics": metrics,
        },
    )
    units = unit_run(games, results, observed)
    (OUT / "upcoming.md").write_text(summary(current, metrics, status, now) + "\n" + units)
    print(f"NFL private forecasts for {len(current)} games. Forward status {status}")


if __name__ == "__main__":
    main()
