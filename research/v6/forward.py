"""Private shadow ledger. No database, paid feed, wager, or publishing dependency."""

import sys
from datetime import datetime, timedelta, timezone

import numpy as np
from analyst import tactics
from model_v4 import CONTEXT
from scipy.special import softmax
from v5.context import FIELDS, adjust, fit_context, signals
from v5.engine import norm
from v5.features import OUT, archive, at, build, read, save
from v5.forward import settle
from v5.report import metrics

from .engine import forecast
from .replay import comparison

ROOT = OUT.parent / "v6"
FIELDS6 = tuple(
    dict.fromkeys((*FIELDS, *CONTEXT, "rest_gap", "load_gap", "movement_size", "key_gap", "total_missing"))
)


def utcnow():
    return datetime.now(timezone.utc)


def valid_xi(t, now):
    return bool(
        t.get("c")
        and t.get("observed")
        and at(t["observed"]) <= now
        and all(
            len(t.get("xi", {}).get(s, [])) == 11 and len({p[0] for p in t["xi"][s]}) == 11
            for s in ("home", "away")
        )
    )


def refresh(m):
    # Verify the live event identity and state before accepting a new lineup.
    data = (
        tactics.get(
            "https://site.web.api.espn.com/apis/site/v2/sports/soccer/"
            + m["league"]
            + "/summary?event="
            + m["id"],
            tries=1,
        )
        or {}
    )
    header = data.get("header") or {}
    for c in header.get("competitions") or []:
        if (
            str(header.get("id")) != m["id"]
            or not c.get("date")
            or at(c["date"]) != at(m["date"])
            or c.get("status", {}).get("type", {}).get("state") != "pre"
        ):
            continue
        rec = tactics.read(data, m, {}) or {}
        rec.update(c=1, observed=utcnow().isoformat())
        if valid_xi(rec, utcnow()) and at(rec["observed"]) < at(m["date"]):
            return rec
    return None


def eligible(g, m, now, late=False):
    if (
        not m
        or "result" in g
        or m.get("hs") is not None
        or m.get("as") is not None
        or m["id"] != g["espn"]
        or at(m["date"]) != at(g["kickoff"])
        or m.get("state") != "pre"
    ):
        return False
    age = timedelta(hours=18) if late else timedelta(minutes=45)
    return (
        now < at(m["date"])
        and now - age <= at(g["issued"]) <= now
        and now - timedelta(hours=36) <= at(g["observed"]) <= at(g["issued"])
        and at(g["analyst_at"]) <= at(g["issued"])
        and g["books"] >= 3
    )


def live_fields(g, x, ctx):
    s = signals(g, x, {"context": ctx}, None)
    s.update({k: float(ctx[k]) for k in CONTEXT if ctx.get(k) is not None})
    s.update(
        rest_gap=x["h_rest"] - x["a_rest"],
        load_gap=x["h_load14"] - x["a_load14"],
        movement_size=max(abs(a - b) for a, b in zip(g["opening"], g["market"])),
    )
    impact = g.get("playerImpact")
    if impact:
        missing = [[float(p["impact"]) for p in impact[side] if p["missing"]] for side in ("home", "away")]
        s["key_gap"] = max(missing[1], default=0) - max(missing[0], default=0)
        s["total_missing"] = sum(map(sum, missing))
    return s


def live_pool(models, league, confirmed, past):
    # Partial pooling by competition and lineup status. Only previously settled matched rows.
    prior = {"core": 0.45, "Market": 0.4, "V4": 0.15}
    names = [k for k in prior if k in models]
    risk = np.zeros(len(names))
    count = 0
    for row in past:
        if not all(k in row["models"] for k in names):
            continue
        weight = 1 + int(row["league"] == league) + int(row["confirmed"] == confirmed)
        risk -= weight * np.log([max(1e-7, row["models"][k][row["result"]]) for k in names])
        count += weight
    w = softmax(np.log([prior[k] for k in names]) - 30 * risk / (count + 600))
    return softmax(sum(v * np.log(norm(models[k])) for k, v in zip(names, w)))


def record(ledger, key, row):
    if at(row["issued"]) >= at(row["kickoff"]):
        return False
    old = ledger.get(key)
    if old and ("result" in old or at(old["issued"]) >= at(row["issued"])):
        return False
    if old and old["id"] == row["id"] and at(old["kickoff"]) == at(row["kickoff"]):
        if old["confirmed"] and not row["confirmed"]:
            return False
        for name in ("first", "matched", "lineup"):
            if name in old:
                row[name] = old[name]
    snap = dict(issued=row["issued"], models=row["models"], confirmed=row["confirmed"])
    row.setdefault("first", snap)
    if not row["late"] and "V4" in row["models"]:
        row["matched"] = snap
    if row["confirmed"]:
        row.setdefault("lineup", snap)
    ledger[key] = row
    return True


def report(rows):
    result = {}
    for name in ("matched", "first", "lineup", "latest"):
        pairs = [(r, r if name == "latest" else r[name]) for r in rows if name == "latest" or name in r]
        if not pairs:
            continue
        y = np.array([r["result"] for r, _ in pairs])
        weeks = [at(r["kickoff"]).strftime("%G-%V") for r, _ in pairs]
        keys = set.intersection(*(set(s["models"]) for _, s in pairs))
        scores = {k: [s["models"][k] for _, s in pairs] for k in keys}
        result[name] = comparison(scores, y, weeks)
        # Report each optional comparator on its actual support, even if introduced later.
        for k in set.union(*(set(s["models"]) for _, s in pairs)) - keys:
            ix = [i for i, (_, s) in enumerate(pairs) if k in s["models"]]
            subset = {label: [pairs[i][1]["models"][label] for i in ix] for label in ("V6", k)}
            result[name][k] = comparison(subset, y[ix], [weeks[i] for i in ix])[k]
        p = np.array(scores["V6"])
        mask = p.max(1) >= 0.65
        if mask.any():
            result[name]["highConfidence"] = metrics(p[mask], y[mask])
    return result


def run(late=False):
    now = utcnow()
    source = read(OUT.parent / "v3-shadow.json")["games"]
    v4 = read(OUT.parent / "v4-ledger.json")
    ledger = read(ROOT / "ledger.gz", {})
    settle(ledger, source, now)
    past = [r for r in ledger.values() if "result" in r and at(r["settled"]) <= now]
    matches, tactics_by_id = archive()
    byid = {m["id"]: m for m in matches}
    candidates = []
    requests = 0
    for key, g in sorted(source.items(), key=lambda item: item[1]["kickoff"]):
        m = byid.get(g.get("espn"))
        if key != g["key"] or not eligible(g, m, now, late):
            continue
        old = ledger.get(key, {})
        t = tactics_by_id.get(g["espn"], {})
        if late:
            if not 8 < (at(m["date"]) - now).total_seconds() / 60 <= 68 or (
                old.get("confirmed") and old["kickoff"] == g["kickoff"]
            ):
                continue
            if requests >= 20:
                break
            requests += 1
            try:
                t = refresh(m)
            except (KeyError, TypeError, ValueError):
                continue
            if not t:
                continue
        elif old.get("sourceIssued") == g["issued"]:
            continue
        confirmed = bool((late or g["confirmed"]) and valid_xi(t, utcnow()))
        peer = v4.get(key, {}).get("last", {})
        if (
            peer.get("espn") != g["espn"]
            or peer.get("kickoff") != g["kickoff"]
            or not at(g["issued"]) <= at(peer["issued"]) <= now
            or "result" in peer
        ):
            peer = {}
        candidates.append((m, dict(g, confirmed=confirmed), t if confirmed else None, peer))
    issued = 0
    if candidates:
        train, state, audit = build(matches, tactics_by_id, cutoff=now)
        inputs = []
        for m, g, t, peer in candidates:
            x = state.features(m, t)
            if x:
                inputs.append((m, x, (g, peer)))
        if inputs:
            scores = forecast(train, inputs)
            correction = fit_context(past, FIELDS6)
            for i, (m, x, (g, peer)) in enumerate(inputs):
                models = {k: scores[k][i].tolist() for k in ("V5core", "matchup", "draw", "temperature")}
                models.update(core=scores["V6"][i].tolist(), Market=g["market"])
                if peer:
                    models["V4"] = peer["models"]["v4"]
                fields = live_fields(g, x, peer.get("context", {}))
                if late:
                    # Absence flags from the prior Analyst run predate the fresh XI.
                    for k in ("absence", "key_gap", "total_missing"):
                        fields.pop(k, None)
                pool = live_pool(models, g["league"], g["confirmed"], past)
                models.update(pool=pool.tolist(), V6=adjust(pool, fields, correction).tolist())
                stamp = utcnow()
                if not eligible(g, m, stamp, late):
                    continue
                issued += record(
                    ledger,
                    g["key"],
                    dict(
                        id=g["espn"],
                        kickoff=g["kickoff"],
                        league=g["league"],
                        issued=stamp.isoformat(),
                        sourceIssued=g["issued"],
                        observed=g["observed"],
                        models=models,
                        signals=fields,
                        late=late,
                        confirmed=g["confirmed"],
                        training=audit["fingerprint"],
                    ),
                )
    save(ROOT / "ledger.gz", ledger)
    perf = report(past)
    perf["coverage"] = dict(
        tracked=len(ledger),
        issued=issued,
        settled=len(past),
        confirmed=sum(r["confirmed"] for r in ledger.values()),
        matched=sum("matched" in r for r in past),
        observedSignals={k: sum(k in r["signals"] for r in ledger.values()) for k in FIELDS6},
    )
    save(ROOT / "metrics.json", perf)
    print(f"### V6 private experiment · {issued} forecasts issued · {len(past)} settled")
    print(
        f"{sum(r['confirmed'] for r in ledger.values())} confirmed lineups among {len(ledger)} tracked games."
    )
    if perf["coverage"]["matched"] < 1000:
        print("Collecting evidence. Fewer than 1,000 matched settlements.")
    for name, stats in perf.get("matched", {}).items():
        print(
            f"- {name} · {stats['n']} games · {stats['accuracy']:.2%} correct · log loss {stats['logLoss']:.5f}"
        )


if __name__ == "__main__":
    run("--lineups" in sys.argv)
