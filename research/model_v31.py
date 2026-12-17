"""Monthly challenger. All decisions are recorded before kickoff in the V3 ledger."""
from collections import Counter, defaultdict
import json
import sys

import numpy as np
from scipy.optimize import minimize, minimize_scalar
from scipy.special import expit, logit, softmax

import model_v3 as base

MARKETS = ("over25", "btts")
MIN_LEAGUE = 250
MIN_GROUP = 100


def fit_goals(rows, kind):
    pairs = [(r["goals"][kind], r["goal_results"][kind]) for r in rows
             if kind in r.get("goals", {}) and kind in r.get("goal_results", {})]
    if len(pairs) < MIN_GROUP:
        return None
    x = np.column_stack((np.ones(len(pairs)), logit([p for p, _ in pairs])))
    y = np.array([v for _, v in pairs])
    prior = np.array([0., .5, .5])

    def objective(w):
        z = x @ w
        return (np.logaddexp(0, z) - y * z).sum() + 20 * np.square(w - prior).sum()

    result = minimize(objective, prior, bounds=[(-.5, .5), (0, 1), (0, 1)])
    if not result.success:
        raise RuntimeError(result.message)
    return result.x.tolist()


def groups(r):
    p = r["v31"]["p"]
    labels = ["favourite" if np.argmax(p) == np.argmax(r["market"]) else "non-favourite"]
    if r.get("absence") or r.get("news"):
        labels.append("availability")
    if r["confirmed"]:
        labels.append("lineup change" if np.max(np.abs(np.subtract(r["analyst"], r["early"]))) >= .05
                      else "confirmed")
    else:
        labels.append("early")
    if r["disagreement"] >= .15:
        labels.append("high disagreement")
    return labels


def errors(rows):
    buckets = defaultdict(list)
    for r in rows:
        for label in groups(r):
            buckets[label].append(r)
    report = {}
    for label, items in buckets.items():
        y = np.array([r["result"] for r in items])
        p = np.array([r["v31"]["p"] for r in items])
        market = np.array([base.probabilities(r["market"]) for r in items])
        diff = base.log_losses(p, y) - base.log_losses(market, y)
        weeks = np.array([base.instant(r["kickoff"]).strftime("%G-%V") for r in items])
        block = False
        if len(items) >= MIN_GROUP and len(set(weeks)) >= 5:
            block = base.week_interval(diff, weeks)[0] > 0
        report[label] = dict(games=len(items), accuracy=float((p.argmax(1) == y).mean()),
                             excess_loss=float(diff.mean()), block=block)
    return report


def train(rows, month):
    counts = Counter(r["league"] for r in rows)
    eligible = {k for k, n in counts.items() if n >= MIN_LEAGUE}
    weights = base.fit(rows, eligible_leagues=eligible) if len(rows) >= base.FIT else base.PRIOR.copy()
    # Calibrate only on raw forecasts issued by earlier monthly fits.
    issued = [r for r in rows if "v31" in r]
    scale = 1.
    if len(issued) >= base.FIT:
        logits = np.log([r["v31"]["raw"] for r in issued])
        y = np.array([r["result"] for r in issued])

        def loss(s):
            return base.log_losses(softmax(logits * s, axis=1), y).sum() + 50 * (s - 1)**2

        scale = float(minimize_scalar(loss, bounds=(.75, 1.25), method="bounded").x)
    return dict(month=month, trained=len(rows), weights=weights, scale=scale,
                goals={k: fit_goals(rows, k) for k in MARKETS}, errors=errors(issued))


def predict(row, model):
    raw = base.forecast(row, model["weights"])["v3"]
    p = softmax(np.log(raw) * model["scale"])
    goals = {}
    for kind, inputs in row.get("goals", {}).items():
        w = model["goals"][kind]
        if w is not None:
            goals[kind] = float(expit(w[0] + np.dot(w[1:], logit(inputs))))
    row["v31"] = dict(month=model["month"], raw=raw, p=p.tolist(), confidence=float(p.max()), goals=goals)
    blocked = [g for g in groups(row) if model["errors"].get(g, {}).get("block")]
    if np.argmax(p) != np.argmax(row["market"]):
        blocked.append("market disagreement")
    row["v31"]["held_back"] = blocked
    row["v31"]["slip_side"] = None if blocked else int(p.argmax())


def compare(rows):
    report = base.score(rows)
    challenger = base.score([dict(r, v3=r["v31"]["p"]) for r in rows])
    report["v31"] = challenger["v3"]
    report["v31_calibration"] = challenger["calibration"]
    if "v3_minus" in challenger:
        report["v31_minus"] = challenger["v3_minus"]
        y = np.array([r["result"] for r in rows])
        weeks = np.array([base.instant(r["kickoff"]).strftime("%G-%V") for r in rows])
        diff = base.log_losses(np.array([r["v31"]["p"] for r in rows]), y) - base.log_losses(
            np.array([r["v3"] for r in rows]), y)
        report["v31_minus"]["v3"] = base.week_interval(diff, weeks)
    report["errors"] = errors(rows)
    picks = [r for r in rows if r["v31"]["slip_side"] is not None]
    report["shadow_picks"] = dict(games=len(picks), hits=sum(r["v31"]["slip_side"] == r["result"] for r in picks))
    for kind in MARKETS:
        sample = [r for r in rows if kind in r["v31"]["goals"] and kind in r.get("goal_results", {})]
        if sample:
            y = np.array([r["goal_results"][kind] for r in sample])
            probs = np.array([r["goals"][kind] + [r["v31"]["goals"][kind]] for r in sample])
            report[kind] = dict(games=len(sample), brier=dict(zip(
                ("model", "analyst", "v31"), np.square(probs - y[:, None]).mean(0).tolist())))
    return report


def update(state, now):
    rows = list(state["games"].values())
    month = now.strftime("%Y-%m")
    if state.get("monthly", {}).get("month") != month:
        past = [r for r in rows if "result" in r and r["kickoff"][:7] < month and base.instant(r["settled"]) <= now]
        state["monthly"] = train(past, month)
    model = state["monthly"]
    for r in rows:
        if r["issued"] == now.isoformat() and base.instant(r["kickoff"]) > now and "result" not in r:
            predict(r, model)
    pending = [r for r in rows if "v31" in r and base.instant(r["kickoff"]) > now]
    report = dict(month=month, trained=model["trained"], upcoming=len(pending),
                  held_back=sum(bool(r["v31"]["held_back"]) for r in pending),
                  active_filters=[k for k, v in model["errors"].items() if v["block"]])
    if "test_keys" in state and "comparison" not in state:
        cohort = [state["games"][k] for k in state["test_keys"]]
        if all("v31" in r for r in cohort):
            state["comparison"] = compare(cohort)
        else:
            report["warning"] = "Incomplete V3.1 coverage of frozen V3 cohort."
    if "comparison" in state:
        report["test"] = state["comparison"]
    return report


def replay(rows):
    rows = sorted(rows, key=lambda r: r["kickoff"])
    boundary = rows[base.FIT - 1]["kickoff"][:7]
    frozen = base.fit(rows[:base.FIT])
    history, test, monthly_only = [], [], []
    for month in sorted({r["kickoff"][:7] for r in rows}):
        model = train(history, month)
        # Keep the simpler monthly refit as a separate benchmark in the replay.
        refit = base.fit(history) if month > boundary else None
        for r in rows:
            if r["kickoff"][:7] != month:
                continue
            row = base.forecast(r, frozen if month > boundary else base.PRIOR)
            predict(row, model)
            history.append(row)
            if month > boundary:
                test.append(row)
                monthly_only.append(base.forecast(r, refit))
    report = compare(test)
    report["monthly_only"] = base.score(monthly_only)["v3"]
    return report


if __name__ == "__main__":
    if "--replay" in sys.argv:
        print(json.dumps(replay(json.loads((base.OUT / "v3-replay.json").read_text())), indent=2))
    else:
        base.main(update)
