"""Independent football challenger. The public dashboard never reads this ledger."""
from collections import defaultdict
from datetime import datetime, timezone
import json
import math
import re

import numpy as np
from scipy.optimize import minimize
from scipy.special import softmax

from analyst.v4_features import archive, dataset, trees
from model_v3 import OUT, instant, probabilities
from v4_schedule import WINDOWS

PRIOR = {"v31": .60, "analyst": .06, "lightgbm": .10, "catboost": .10,
         "bayes": .04, "dixon": .05, "model": .05}
CONTEXT = ("new_coach", "travel", "temperature", "windSpeed", "precipitation", "ref_home", "ref_cards")


def lookup(clubs, name):
    def norm(s):
        return re.sub(r"\W+", "", s.casefold())
    found = [c for c in clubs if any(norm(name) == norm(n) for n in c["names"])]
    return found[0] if len(found) == 1 else {}


def distance(a, b):
    lat, lon, other, lng = map(math.radians, [*a, *b])
    hav = math.sin((lat-other)/2)**2 + math.cos(lat)*math.cos(other)*math.sin((lon-lng)/2)**2
    return 12742 * math.asin(math.sqrt(min(1., hav)))


def context(m, clubs, t, refs, now):
    info = {}
    home, away = (lookup(clubs, m[s]) for s in ("home", "away"))
    if home.get("ground") and away.get("ground"):
        info["travel"] = distance(home["ground"], away["ground"]) / 1000
    if home.get("since") and away.get("since"):
        ages = [(now.date() - datetime.fromisoformat(c["since"]).date()).days for c in (home, away)]
        if min(ages) >= 0:
            info["new_coach"] = int(ages[0] < 45) - int(ages[1] < 45)
    if t.get("observed") and instant(t["observed"]) <= now:
        for k in ("temperature", "windSpeed", "precipitation"):
            if k in t:
                info[k] = t[k]
        history = refs.get(t.get("referee"), [])
        if len(history) >= 20:
            info["ref_home"] = sum(x for x, _ in history)/len(history)
            cards = [c for _, c in history if c is not None]
            if len(cards) >= 20:
                info["ref_cards"] = sum(cards)/len(cards)
    return info


def fit_context(past):
    # Missing inputs stay neutral after centering. Fit corrections only with repeated observations.
    params = {}
    for k in CONTEXT:
        values = [r["context"][k] for r in past if k in r["context"]]
        if len(values) >= 100 and np.std(values) > 1e-6:
            params[k] = [float(np.mean(values)), float(np.std(values))]
    if not params:
        return {}
    x = np.array([standardize(r["context"], params) for r in past])
    offset = np.log([r["pool"] for r in past])
    y = np.array([r["result"] for r in past])

    def objective(w):
        p = softmax(offset + x @ w.reshape(-1, 3), axis=1)
        loss = -np.log(p[np.arange(len(y)), y]).sum() + 100 * w @ w
        p[np.arange(len(y)), y] -= 1
        return loss, (x.T @ p).ravel() + 200 * w

    fit = minimize(objective, np.zeros(3*len(params)), jac=True, method="L-BFGS-B")
    return dict(params=params, weights=fit.x.reshape(-1, 3).tolist()) if fit.success else {}


def standardize(data, params):
    return [np.clip((data.get(k, mean)-mean)/sd, -3, 3) for k, (mean, sd) in params.items()]


def combine(models, past, league, confirmed, ctx, adjustment):
    # Shrink each expert's paired loss relative to V3.1. Give more weight to similar games.
    weights = {}
    for name, prior in PRIOR.items():
        if name not in models:
            continue
        loss, count = 0., 0.
        for old in past:
            if name not in old["models"]:
                continue
            y = old["result"]
            weight = 1 + int(old["league"] == league) * 3 + int(old["confirmed"] == confirmed)
            loss += weight * math.log(old["models"]["v31"][y] / old["models"][name][y])
            count += weight
        weights[name] = prior * math.exp(-np.clip(20*loss/(count+300), -2, 4))
    total = sum(weights.values())
    weights = {k: float(w/total) for k, w in weights.items()}
    logits = sum(w*np.log(probabilities(models[k])) for k, w in weights.items())
    delta = standardize(ctx, adjustment["params"]) @ np.array(adjustment["weights"]) if adjustment else 0
    return softmax(logits).tolist(), softmax(logits + delta).tolist(), weights


def holdbacks(row, p):
    reasons = list(row["v31"]["held_back"])
    best = int(np.argmax(p))
    if row["blocked"][best]:
        reasons.append("pre-match check")
    if best != np.argmax(row["market"]) or best != np.argmax(row["model"]):
        reasons.append("favourites disagree")
    if max(p) < .55 or -np.dot(p, np.log(p)) > 1.0:
        reasons.append("uncertain result")
    if row["disagreement"] > .2:
        reasons.append("sources disagree")
    return reasons


def correlated_leagues(past):
    """Compare daily favourite prediction errors on shared match days."""
    days = defaultdict(lambda: defaultdict(list))
    for r in past:
        p = r["models"]["v4"]
        days[r["league"]][r["kickoff"][:10]].append(int(np.argmax(p) == r["result"]) - max(p))
    blocked = set()
    for a in days:
        for b in days:
            if b <= a:
                continue
            common = sorted(days[a].keys() & days[b].keys())
            if len(common) < 30:
                continue
            x, y = [[np.mean(days[k][d]) for d in common] for k in (a, b)]
            if min(np.std(x), np.std(y)) > 1e-6 and abs(np.corrcoef(x, y)[0, 1]) >= .4:
                blocked.add(frozenset([a, b]))
    return blocked


def slip(rows, past=()):
    linked = correlated_leagues(past)
    chosen, teams, leagues = [], set(), set()
    for r in sorted(rows, key=lambda r: -max(r["models"]["v4"])):
        if r["held"] or r["league"] in leagues or teams.intersection(r["teams"]):
            continue
        if any(frozenset([r["league"], other["league"]]) in linked and
               r["kickoff"][:10] == other["kickoff"][:10] for other in chosen):
            continue
        chosen.append(r)
        teams.update(r["teams"])
        leagues.add(r["league"])
        if len(chosen) == 3:
            break
    return dict(legs=[dict(key=r["key"], side=int(np.argmax(r["models"]["v4"]))) for r in chosen],
                independent_probability=math.prod(max(r["models"]["v4"]) for r in chosen) if chosen else None)


def settle(ledger, games):
    for key, item in list(ledger.items()):
        row = games.get(key)
        if not row:
            # A V3 cache reset must not erase previously settled V4 forecasts.
            if "result" not in item["last"]:
                del ledger[key]
        elif row["kickoff"] != item["last"]["kickoff"]:
            del ledger[key]
        elif "result" in row and "result" not in item["last"]:
            for snap in [item["last"], *item["windows"].values()]:
                snap["result"] = row["result"]
                snap["goal_results"] = row.get("goal_results", {})
                snap["miss"] = int(np.argmax(snap["models"]["v4"])) != row["result"]
                snap["surprise"] = -math.log(snap["models"]["v4"][row["result"]])
                snap["loss_vs_market"] = {
                    name: math.log(snap["models"]["market"][row["result"]] / p[row["result"]])
                    for name, p in snap["models"].items()
                }


def record(ledger, forecast):
    lead = (instant(forecast["kickoff"]) - instant(forecast["issued"])).total_seconds()/60
    if lead <= 0:
        return
    item = ledger.setdefault(forecast["key"], {"windows": {}})
    if "last" in item and ("result" in item["last"] or instant(item["last"]["issued"]) >= instant(forecast["issued"])):
        return
    if "last" in item and item["last"]["kickoff"] != forecast["kickoff"]:
        item = ledger[forecast["key"]] = {"windows": {}}
    item.setdefault("first", forecast.copy())
    item["last"] = forecast
    for name, (low, high) in WINDOWS.items():
        if low <= lead <= high:
            item["windows"][name] = forecast.copy()
    if forecast["confirmed"]:
        item["windows"].setdefault("lineups", forecast.copy())


def produce(games, ledger, matches, tactics, clubs, now):
    settle(ledger, games)
    past = [v["last"] for v in ledger.values() if "result" in v["last"]]
    pending = {r["espn"]: r for r in games.values() if r.get("espn") and "v31" in r and
               "result" not in r and instant(r["kickoff"]) > now and
               0 <= (now-instant(r["issued"])).total_seconds() <= 900}
    if not pending:
        return
    by_id = {m["id"]: m for m in matches if instant(m["date"]) < now or m.get("hs") is None}
    refs = defaultdict(list)
    for m in by_id.values():
        t = tactics.get(m["id"], {})
        if t.get("referee") and m.get("finish") == "FT" and m.get("hs") is not None:
            cards = [t.get("st", {}).get(s, {}).get("yellowCards") for s in ("home", "away")]
            refs[t["referee"]].append((int(m["hs"] > m["as"]), sum(cards) if None not in cards else None))
    train, upcoming = dataset(list(by_id.values()), tactics, pending)
    ids = [k for k in upcoming if instant(by_id[k]["date"]) == instant(pending[k]["kickoff"])]
    if not ids or len(train) < 2000:
        return
    tree_preds = trees(train, [upcoming[k] for k in ids])
    adjustment = fit_context(past)
    issued = datetime.now(timezone.utc)
    for gid, models in zip(ids, tree_preds):
        m, r = by_id[gid], pending[gid]
        models.update(model=r["model"], analyst=r["analyst"], market=r["market"], v3=r["v3"], v31=r["v31"]["p"])
        if r.get("dixon"):
            models["dixon"] = r["dixon"]
        ctx = context(m, clubs, tactics.get(gid, {}), refs, now)
        pool, p, weights = combine(models, past, r["league"], r["confirmed"], ctx, adjustment)
        models["v4"] = p
        signals = {}
        for side, prefix in (("home", "h"), ("away", "a")):
            signals[side] = {k: upcoming[gid].get(prefix+"_"+k) for k in
                             ("rest", "load14", "minutes14", "rotation", "tactics", "replacement", "chemistry")}
        record(ledger, dict(espn=gid, signals=signals, lineupChanges=r.get("lineupChanges"),
                            playerImpact=r.get("playerImpact"), key=r["key"], league=r["league"], kickoff=r["kickoff"], issued=issued.isoformat(),
                            teams=[m["hid"], m["aid"]], confirmed=r["confirmed"], held=holdbacks(r, p),
                            models=models, pool=pool, context=ctx, weights=weights, goals=r["v31"]["goals"]))


def main():
    from performance import render
    path = OUT / "v4-ledger.json"
    if not path.exists():
        print("**Starting a new V4 ledger.** No previous cache was restored.")
    ledger = json.loads(path.read_text()) if path.exists() else {}
    source = json.loads((OUT / "v3-shadow.json").read_text())
    now = datetime.now(timezone.utc)
    coach_file = OUT / "coaches.json"
    coaches = json.loads(coach_file.read_text()) if coach_file.exists() else {}
    clubs = coaches["clubs"] if coaches and instant(coaches["fetched"]) <= now and not coaches["faults"] else []
    produce(source["games"], ledger, *archive(), clubs, now)
    now = datetime.now(timezone.utc)
    pending = [v["last"] for v in ledger.values() if 0 < (instant(v["last"]["kickoff"])-now).total_seconds() <= 86400
               and (now-instant(v["last"]["issued"])).total_seconds() <= 21600]
    picks = slip(pending, [v["last"] for v in ledger.values() if "result" in v["last"]])
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(ledger, allow_nan=False, separators=(",", ":")))
    temp.replace(path)
    (OUT / "v4-slip.json").write_text(json.dumps(picks))
    metrics = render(ledger)
    from v4_public import publish
    publish(ledger, metrics, source["games"], now, OUT, correlated_leagues)
    print(f"### V4 · {len(pending)} upcoming · {len(picks['legs'])} shadow selections")
    if picks["legs"]:
        print(f"Chance of all selections winning assuming independence: {picks['independent_probability']:.1%}.")
    print("Download the Model Performance artifact for the forward results.")


if __name__ == "__main__":
    main()
