"""Predefined V6 review cohort, kept separate from rolling performance."""

from datetime import timedelta, timezone
from v5.features import at
from .replay import comparison

TARGET = 1000
MODELS = ("V6", "V4", "Market", "V5core")


def review(ledger, now):
    # Select by kickoff before reading outcomes. A delayed result must not change the sample.
    rows = {}
    duplicates = 0
    for row in ledger.values():
        snap = row.get("matched")
        kickoff = at(row["kickoff"])
        if not snap or kickoff > now:
            continue
        if at(snap["issued"]) >= kickoff or not all(k in snap["models"] for k in MODELS):
            raise ValueError("Invalid matched forecast")
        identity = (kickoff, row["id"])
        if identity in rows:
            duplicates += 1
            if at(snap["issued"]) <= at(rows[identity]["matched"]["issued"]):
                continue
        rows[identity] = row
    cohort = [rows[key] for key in sorted(rows)[:TARGET]]
    pending = [r for r in cohort if "result" not in r or at(r["settled"]) > now]
    result = dict(
        target=TARGET,
        started=len(cohort),
        settled=len(cohort) - len(pending),
        overdue=sum(now - at(r["kickoff"]) > timedelta(hours=48) for r in pending),
        duplicates=duplicates,
        ready=len(cohort) == TARGET and not pending,
        confirmed=sum(r["matched"]["confirmed"] for r in cohort),
    )
    if result["ready"]:
        scores = {k: [r["matched"]["models"][k] for r in cohort] for k in MODELS}
        weeks = [at(r["kickoff"]).astimezone(timezone.utc).strftime("%G-%V") for r in cohort]
        result["models"] = comparison(scores, [r["result"] for r in cohort], weeks)
    return result


def summary(status):
    print(
        f"Review sample · {status['settled']:,} of {status['target']:,} settled · "
        f"{status['started']:,} started · {status['confirmed']:,} with confirmed lineups"
    )
    if status["overdue"]:
        print(
            f"::warning::{status['overdue']} matched results are over 48 hours late. Check the settlement feed."
        )
    if status["duplicates"]:
        print(f"::warning::{status['duplicates']} duplicate fixture records excluded from the review.")
    if not status["ready"]:
        return
    print("## First 1,000 matched results ready for review")
    print("::notice::V6 review sample complete. No production changes made.")
    print("| Model | Accuracy | Log loss | Brier | Calibration error | V6 minus model loss, 95% interval |")
    print("|---|---:|---:|---:|---:|---:|")
    for name, stats in status["models"].items():
        bounds = stats["interval"]
        interval = "—" if name == "V6" or bounds is None else f"{bounds[0]:+.5f} to {bounds[1]:+.5f}"
        print(
            f"| {name} | {stats['accuracy']:.2%} | {stats['logLoss']:.5f} | "
            f"{stats['brier']:.5f} | {stats['ece']:.2%} | {interval} |"
        )
