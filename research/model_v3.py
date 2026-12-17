"""Shadow football forecasts. The public predictions and market-info-v1 never read this state."""
from datetime import datetime, timezone
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from scipy.special import softmax

from sportsintel.blend import log_losses, week_interval

OUT = Path(__file__).resolve().parent / "out"
FIT, TEST = 300, 800
# Coefficients correct the consensus log probabilities. Strong shrinkage for sparse signals.
PRIOR = {"model": .08, "analyst": .12, "movement": 0., "lineup": 0., "absence": 0.,
         "news": 0., "chances": 0., "home": 0., "draw": 0.}
SIDE = np.array([1., 0., -1.])
DRAW = np.array([0., 1., 0.])


def probabilities(p):
    a = np.asarray(p, dtype=float)
    if a.shape != (3,) or not np.all(np.isfinite(a) & (a > 0)) or abs(a.sum() - 1) > .002:
        raise ValueError("Invalid 1X2 probabilities")
    return a / a.sum()


def features(row):
    market = np.log(probabilities(row["market"]))
    analyst = np.log(probabilities(row["analyst"]))
    return {
        "model": np.log(probabilities(row["model"])) - market,
        "analyst": analyst - market,
        "movement": market - np.log(probabilities(row["opening"])),
        "lineup": analyst - np.log(probabilities(row["early"])) if row["confirmed"] else np.zeros(3),
        "absence": SIDE * row.get("absence", 0),
        "news": SIDE * row.get("news", 0),
        "chances": SIDE * row.get("chances", 0),
        "home": SIDE, "draw": DRAW,
        "home/" + row["league"]: SIDE, "draw/" + row["league"]: DRAW,
    }


def fit(rows, *, eligible_leagues=None):
    """Multinomial logistic regression with a market offset and pooled league effects."""
    if not rows:
        return PRIOR.copy()
    fs = [features(r) for r in rows]
    names = sorted(set().union(*fs))
    if eligible_leagues is not None:
        # V3.1 requires enough history before estimating home or draw corrections.
        names = [k for k in names if k not in ("home", "draw") and
                 ("/" not in k or k.split("/", 1)[1] in eligible_leagues)]
    x = np.array([[f.get(k, (0., 0., 0.)) for k in names] for f in fs])
    y = np.array([r["result"] for r in rows])
    offset = np.log([probabilities(r["market"]) for r in rows])
    start = np.array([PRIOR.get(k, 0.) for k in names])
    ridge = np.array([200. if "/" in k or k in ("news", "absence", "chances") else 40. for k in names])

    def objective(w):
        p = softmax(offset + np.einsum("nki,k->ni", x, w), axis=1)
        loss = log_losses(p, y).sum() + .5 * np.dot(ridge, (w - start)**2)
        p[np.arange(len(y)), y] -= 1
        return loss, np.einsum("nki,ni->k", x, p) + ridge * (w - start)

    bounds = {"model": (0, .4), "analyst": (0, .4)}
    result = minimize(objective, start, jac=True, method="L-BFGS-B",
                      bounds=[bounds.get(k, (-.3, .3)) for k in names])
    if not result.success:
        raise RuntimeError(result.message)
    return dict(zip(names, result.x.tolist()))


def forecast(row, weights):
    offset = np.log(probabilities(row["market"]))
    p = softmax(offset + sum(weights.get(k, 0.) * v for k, v in features(row).items()))
    sources = np.array([row[k] for k in ("market", "model", "analyst")])
    return dict(row, v3=p.tolist(), confidence=float(p.max()),
                disagreement=float(np.ptp(sources, axis=0).max()))


def score(rows):
    y = np.array([r["result"] for r in rows])
    weeks = np.array([datetime.fromisoformat(r["kickoff"]).strftime("%G-%V") for r in rows])
    report = {"games": len(rows)}
    losses = {}
    for name in ("market", "model", "analyst", "v3"):
        p = np.array([probabilities(r[name]) for r in rows])
        losses[name] = log_losses(p, y)
        report[name] = dict(log_loss=float(losses[name].mean()),
                            brier=float(np.square(p - np.eye(3)[y]).sum(axis=1).mean()),
                            accuracy=float((p.argmax(axis=1) == y).mean()))
    if len(set(weeks)) >= 5:
        report["v3_minus"] = {k: week_interval(losses["v3"] - losses[k], weeks)
                              for k in ("market", "model", "analyst")}
    p = np.array([probabilities(r["v3"]) for r in rows])
    report["calibration"] = []
    for lo, hi in ((0, .5), (.5, .6), (.6, .7), (.7, .8), (.8, 1.01)):
        mask = (p.max(axis=1) >= lo) & (p.max(axis=1) < hi)
        if mask.any():
            report["calibration"].append(dict(games=int(mask.sum()), predicted=float(p[mask].max(axis=1).mean()),
                                              observed=float((p[mask].argmax(axis=1) == y[mask]).mean())))
    return report


def replay(rows):
    rows = sorted(rows, key=lambda r: r["kickoff"])
    # Leave the whole boundary month out of scoring so all training outcomes precede evaluation.
    boundary = rows[FIT - 1]["kickoff"][:7]
    weights = fit(rows[:FIT])
    return score([forecast(r, weights) for r in rows if r["kickoff"][:7] > boundary])


def instant(stamp):
    d = datetime.fromisoformat(stamp)
    if d.tzinfo is None:
        raise ValueError("Expected a timestamp with time zone")
    return d.astimezone(timezone.utc)


def update(state, snapshot, now):
    """One forecast per game, replaced only before kickoff. A schedule change invalidates the old row."""
    observed = instant(snapshot["at"])
    if observed > now or (state.get("last") and observed <= instant(state["last"])):
        raise ValueError("Stale or out-of-order V3 input")
    games = state.setdefault("games", {})
    for result in snapshot["results"]:
        row = games.get(result["key"])
        if not row or "result" in row or result["result"] not in (0, 1, 2):
            continue
        if instant(row["kickoff"]) != instant(result["kickoff"]):
            del games[result["key"]]
        elif instant(row["kickoff"]) <= observed:
            row.update(result=result["result"], settled=now.isoformat(), goal_results=result.get("goals") or {})

    settled = sorted((r for r in games.values() if "result" in r), key=lambda r: (r["kickoff"], r["key"]))
    if not state.get("frozen"):
        state["weights"] = fit(settled[:FIT])
        if len(settled) >= FIT:
            state["frozen"] = now.isoformat()
            state["training_keys"] = [r["key"] for r in settled[:FIT]]

    skipped = 0
    for raw in snapshot["upcoming"]:
        key = raw["key"]
        old = games.get(key)
        if old and "result" in old:
            continue
        kickoff = instant(raw["kickoff"])
        if old and instant(old["kickoff"]) != kickoff:
            del games[key]
            old = None
        if (kickoff <= now or instant(raw["observed"]) > observed or instant(raw["analyst_at"]) > observed
                or raw["books"] < 3 or "result" in raw):
            skipped += 1
            continue
        if old and old["confirmed"] and not raw["confirmed"]:
            continue
        row = dict(raw, opening=old["opening"] if old else raw["market"],
                   issued=now.isoformat(), frozen=state.get("frozen"))
        try:
            games[key] = forecast(row, state["weights"])
        except ValueError:
            skipped += 1

    state["last"] = snapshot["at"]
    pending = [r for r in games.values() if instant(r["kickoff"]) > now and "result" not in r]
    report = dict(upcoming=len(pending), confirmed=sum(r["confirmed"] for r in pending),
                  skipped=skipped, settled=len(settled), frozen=state.get("frozen"))
    if state.get("frozen"):
        # Select by kickoff before looking at outcomes. Do not skip a slow settlement.
        cohort = sorted((r for r in games.values() if r["frozen"] == state["frozen"] and instant(r["kickoff"]) <= now),
                        key=lambda r: (r["kickoff"], r["key"]))[:TEST]
        report["test_settled"] = sum("result" in r for r in cohort)
        if report["test_settled"] == TEST and "test" not in state:
            state["test"] = score(cohort)
            intervals = state["test"].get("v3_minus", {})
            state["test"]["beats_model_and_market"] = all(
                k in intervals and intervals[k][1] < 0 for k in ("model", "market"))
            state["test_keys"] = [r["key"] for r in cohort]
        if "test" in state:
            report["test"] = state["test"]
    return report


def main(challenger=None):
    ledger = OUT / "v3-shadow.json"
    if not ledger.exists():
        print("**Starting a new V3 ledger.** No prior cache was restored.")
    state = json.loads(ledger.read_text()) if ledger.exists() else {}
    data = json.loads((OUT / "v3-input.json").read_text())
    now = datetime.now(timezone.utc)
    report = update(state, data, now)
    comparison = challenger(state, now) if challenger else None
    temp = ledger.with_suffix(".tmp")
    temp.write_text(json.dumps(state, allow_nan=False, separators=(",", ":")))
    temp.replace(ledger)
    print("### Model V3 shadow forecasts")
    print(f"{report['upcoming']} upcoming ({report['confirmed']} confirmed lineups), "
          f"{report['settled']} settled, {report['skipped']} invalid inputs skipped.")
    if not report["frozen"]:
        print(f"Learning until {FIT} results. No test score yet.")
    elif "test" not in report:
        print(f"Weights frozen. {report['test_settled']} of {TEST} test games settled.")
    else:
        print("```json\n" + json.dumps(report["test"], indent=2) + "\n```")
    if comparison:
        print("### Model V3.1 monthly challenger")
        print("```json\n" + json.dumps(comparison, indent=2) + "\n```")


if __name__ == "__main__":
    main()
