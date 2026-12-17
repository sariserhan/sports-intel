"""Allowlisted V4 site data. Never serialize a ledger, weights or notes into site_sections."""
import json
from datetime import datetime

SOURCES = {"v4": "V4", "model": "LightGBM", "lightgbm": "V4-LightGBM", "catboost": "CatBoost",
           "bayes": "Bayesian", "market": "Market", "dixon": "Dixon-Coles", "analyst": "Analyst",
           "v3": "V3", "v31": "V3.1"}


def game_data(item, original):
    row = item["last"]
    gid = row.get("espn") or original.get("espn")
    if not gid or original.get("kickoff") != row["kickoff"]:
        return None
    models = {name: row["models"][k] for k, name in SOURCES.items() if k in row["models"]}
    p = models["V4"]
    pick = p.index(max(p))
    peers = [v for k, v in models.items() if k not in ("V4", "Market")]
    points = {}
    for tag, snap in [("first", item.get("first")), *item["windows"].items(), ("latest", row)]:
        if not snap or snap["kickoff"] != row["kickoff"]:
            continue
        point = points.setdefault(snap["issued"], dict(issuedAt=snap["issued"], checkpoints=[],
                                  confirmed=snap["confirmed"], probabilities=snap["models"]["v4"]))
        point["checkpoints"].append(tag)
    return dict(id=gid, fixtureKey=row["key"], league=row["league"], kickoff=row["kickoff"],
                source="V4", status="experimental", issuedAt=row["issued"], confirmed=row["confirmed"],
                probabilities=models, confidence=max(p), agreement=dict(
                    matching=sum(v.index(max(v)) == pick for v in peers), total=len(peers)),
                history=sorted(points.values(), key=lambda s: datetime.fromisoformat(s["issuedAt"])),
                lineupChanges=row.get("lineupChanges"), playerImpact=row.get("playerImpact"),
                signals=row.get("signals"), teams=row["teams"], heldBack=bool(row["held"]))


def publish(ledger, metrics, games, now, out, correlations):
    from performance import NAMES
    mapping = {NAMES[k]: name for k, name in SOURCES.items()}
    performance = {league: {**group, "models": {mapping[k]: v for k, v in group["models"].items()}}
                   for league, group in metrics.items()}
    rows = [game_data(item, games.get(key, {})) for key, item in ledger.items()]
    past = [v["last"] for v in ledger.values() if "result" in v["last"]]
    body = dict(version=1, generatedAt=now.isoformat(), games=[r for r in rows if r],
                performance=performance, correlatedLeagues=sorted(sorted(pair) for pair in correlations(past)))
    temp = out / "v4-site.tmp"
    temp.write_text(json.dumps(body, allow_nan=False, separators=(",", ":")))
    temp.replace(out / "v4-site.json")
