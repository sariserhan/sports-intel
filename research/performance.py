"""Generate a self-contained aggregate dashboard. Never embed team, player or fixture records."""
from collections import defaultdict
import json
from pathlib import Path
import sys

import numpy as np

from model_v3 import OUT

NAMES = {"v4": "V4 ensemble", "model": "Original Model", "lightgbm": "LightGBM", "catboost": "CatBoost",
         "bayes": "Bayesian", "market": "Bookmakers", "dixon": "Dixon-Coles", "analyst": "Analyst",
         "v3": "V3", "v31": "V3.1"}
LEAGUES = {
    "en.1": "Premier League", "it.1": "Serie A", "de.1": "Bundesliga", "fr.1": "Ligue 1",
    "es.1": "La Liga", "tr.1": "Süper Lig", "gr.1": "Greek Super League", "nl.1": "Eredivisie",
    "pt.1": "Primeira Liga",
    "eng.1": "Premier League",
    "eng.2": "Championship",
    "eng.3": "League One",
    "eng.4": "League Two",
    "eng.5": "National League",
    "esp.1": "LaLiga",
    "esp.2": "LaLiga 2",
    "ita.1": "Serie A",
    "ita.2": "Serie B",
    "ger.1": "Bundesliga",
    "ger.2": "2. Bundesliga",
    "fra.1": "Ligue 1",
    "ned.1": "Eredivisie",
    "por.1": "Primeira Liga",
    "tur.1": "Süper Lig",
    "sco.1": "Scottish Premiership",
    "bel.1": "Belgian Pro League",
    "aut.1": "Austrian Bundesliga",
    "den.1": "Danish Superliga",
    "gre.1": "Greek Super League",
    "ksa.1": "Saudi Pro League",
    "bra.1": "Brasileirão",
    "usa.1": "MLS",
    "jpn.1": "J1 League",
    "rsa.1": "South African Premiership",
    "aus.1": "A-League",
    "nor.1": "Eliteserien",
    "swe.1": "Allsvenskan",
    "chi.1": "Chilean Primera",
    "col.1": "Colombian Primera A",
    "conmebol.libertadores": "Copa Libertadores",
    "conmebol.sudamericana": "Copa Sudamericana",
    "concacaf.champions": "Concacaf Champions Cup",
    "arg.1": "Argentine Primera",
    "fra.2": "Ligue 2",
    "ned.2": "Eerste Divisie",
    "sco.2": "Scottish Championship",
    "uefa.champions": "Champions League",
    "uefa.europa": "Europa League",
    "uefa.europa.conf": "Conference League",
    "uefa.nations": "Nations League",
    "eng.fa": "FA Cup",
    "eng.league_cup": "League Cup",
    "esp.copa_del_rey": "Copa del Rey",
    "ita.coppa_italia": "Coppa Italia",
    "ger.dfb_pokal": "DFB-Pokal",
    "fra.coupe_de_france": "Coupe de France",
    "ned.cup": "KNVB Cup",
    "por.taca.portugal": "Taça de Portugal",
    "sco.tennents": "Scottish Cup",
    "sco.cis": "Scottish League Cup",
    "ksa.kings.cup": "King's Cup"
}


def metrics(p, y):
    p = np.asarray(p, float)
    p /= p.sum(axis=1, keepdims=True)
    y = np.asarray(y)
    hit = p.argmax(1) == y
    end = np.flatnonzero(hit != hit[-1])
    streak = len(y) - (int(end[-1])+1 if len(end) else 0)
    confidence = p.max(1)
    bins = []
    for lo, hi in ((0, .4), (.4, .5), (.5, .6), (.6, .7), (.7, 1.01)):
        mask = (confidence >= lo) & (confidence < hi)
        bins.append([float(confidence[mask].mean()), float(hit[mask].mean())] if mask.any() else None)
    return dict(n=len(y), loss=float(-np.log(p[np.arange(len(y)), y].clip(1e-12)).mean()),
                brier=float(np.square(p-np.eye(p.shape[1])[y]).sum(1).mean()), acc=float(hit.mean()),
                streak=("W" if hit[-1] else "L")+str(streak), bins=bins)


def summary(items):
    rows = [v["last"] for v in items]
    models, timings, markets, errors = {}, {}, {}, {}
    for k, name in NAMES.items():
        sample = [r for r in rows if k in r["models"]]
        if sample:
            models[name] = metrics([r["models"][k] for r in sample], [r["result"] for r in sample])
    for k in ("24h", "6h", "60m", "lineups", "15m"):
        sample = [v["windows"][k] for v in items if k in v["windows"]]
        if sample:
            timings[k] = metrics([r["models"]["v4"] for r in sample], [r["result"] for r in sample])
    paired = [v for v in items if all(k in v["windows"] for k in ("24h", "6h", "60m", "15m"))]
    if paired:
        for k in ("24h", "6h", "60m", "15m"):
            timings[k+" paired"] = metrics([v["windows"][k]["models"]["v4"] for v in paired],
                                           [v["last"]["result"] for v in paired])
    for k, name in (("btts", "Both teams score"), ("over25", "Over 2.5")):
        sample = [r for r in rows if k in r.get("goals", {}) and k in r.get("goal_results", {})]
        if sample:
            markets[name] = metrics([[1-r["goals"][k], r["goals"][k]] for r in sample],
                                    [r["goal_results"][k] for r in sample])
    for label in ("eligible", "held back", "confirmed", "early"):
        sample = [r for r in rows if "held" in r and label in
                  ("held back" if r["held"] else "eligible", "confirmed" if r["confirmed"] else "early")]
        if sample:
            errors[label] = metrics([r["models"]["v4"] for r in sample], [r["result"] for r in sample])
    return dict(models=models, timings=timings, markets=markets, errors=errors,
                start=rows[0]["kickoff"][:10], end=rows[-1]["kickoff"][:10])


def render(ledger, replay=False):
    items = sorted((v for v in ledger.values() if "result" in v["last"]),
                   key=lambda v: (v["last"]["kickoff"], v["last"]["key"]))
    grouped = defaultdict(list)
    for item in items:
        grouped[item["last"]["league"]].append(item)
    data = {"All leagues": summary(items)} if items else {}
    for k in sorted(grouped):
        data[LEAGUES.get(k, k)] = summary(grouped[k])
    template = Path(__file__).with_name("performance.html").read_text()
    html = template.replace("__MODE__", "Historical replay" if replay else "Forward test")
    html = html.replace("__NOTE__", "Historical lineups may only be known close to kickoff. This replay excludes live prices." if replay else "Paired timing rows cover only games with all four timed forecasts.")
    html = html.replace("__DATA__", json.dumps(data, allow_nan=False).replace("<", "\\u003c"))
    target = OUT / ("performance-replay.html" if replay else "performance.html")
    target.write_text(html)
    return data


if __name__ == "__main__":
    if "--replay" in sys.argv:
        matches = json.loads((OUT / "v4-replay.json").read_text())
        data = render({r["key"]: dict(last=r, windows={}) for r in matches}, True)
        for name, s in data["All leagues"]["models"].items():
            print(name, s["n"], s["acc"], s["loss"])
    else:
        render(json.loads((OUT / "v4-ledger.json").read_text()))
