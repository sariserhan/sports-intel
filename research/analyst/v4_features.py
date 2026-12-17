"""Chronological feature builder for the independent V4 tree and Bayesian forecasts."""
from collections import defaultdict, deque
import json
from pathlib import Path

import numpy as np
from scipy.stats import skellam

from analyst import features as F

ROOT = Path(__file__).resolve().parents[1]


def role(position):
    pos = position.split("-")[0]
    if pos in ("G", "GK"):
        return "keeper"
    if pos in ("CD", "CB", "D", "RB", "LB", "RWB", "LWB"):
        return "defence"
    return "midfield" if "M" in pos else "attack"


class Form:
    def __init__(self):
        self.results = deque(maxlen=16)
        self.starts = deque(maxlen=10)
        self.shapes = deque(maxlen=6)
        self.minutes = deque(maxlen=10)

    def side(self, venue, date, expected, actual, players):
        previous = list(self.results)
        same = [r for r in previous if r[0] == venue]
        # Gamma-Poisson posterior means for goals scored and conceded at this venue.
        gf, ga = (1.5, 1.2) if venue == "home" else (1.2, 1.5)
        data = {"venue_for": (6 * gf + sum(r[1] for r in same)) / (6 + len(same)),
                "venue_against": (6 * ga + sum(r[2] for r in same)) / (6 + len(same)),
                "form": sum(r[3] for r in previous[-6:]) / max(1, len(previous[-6:])),
                "venue_form": sum(r[3] for r in same) / (3 + len(same))}
        if len(self.shapes) >= 2:
            data["tactics"] = sum(s != self.shapes[-1] for s in list(self.shapes)[:-1]) / (len(self.shapes)-1)
        xi = set(actual or expected)
        if not xi:
            return data
        if self.starts:
            data["rotation"] = len(self.starts[-1] - xi)
            data["chemistry"] = sum(len(xi & past) * (len(xi & past)-1) for past in self.starts) / (110 * len(self.starts))
        minutes = [m for when, m in self.minutes if 0 < F.days(when, date) <= 14]
        if minutes and all(m for m in minutes):
            data["minutes14"] = sum(sum(m.get(p, 0) for p in xi) for m in minutes) / len(xi)

        def value(pid):
            stats = players.get(pid)
            return stats["value"] / (stats["games"] + 10) if stats else 0.

        for unit in ("keeper", "defence", "midfield", "attack"):
            known = [p for p in xi if p in players and players[p]["role"] == unit]
            if known:
                data[unit] = sum(value(p) for p in sorted(known))
                if unit == "keeper":
                    saves = sum(players[p]["saves"] for p in known)
                    faced = sum(players[p]["faced"] for p in known)
                    if faced:
                        data["save_rate"] = (saves + 7) / (faced + 10)
        if actual and len(expected) == 11:
            data["replacement"] = sum(value(p) for p in sorted(xi)) - sum(value(p) for p in expected)
        return data

    def record(self, m, t, side, gf, ga, residual, players):
        self.results.append((side, gf, ga, residual))
        self.minutes.append((m["date"], t.get("minutes", {}).get(side)))
        if t.get("f", {}).get(side):
            self.shapes.append(t["f"][side])
        xi = t.get("xi", {}).get(side, [])
        if len(xi) != 11:
            return
        self.starts.append({p[0] for p in xi})
        for pid, pos, _ in xi:
            stats = players[pid]
            stats["role"] = role(pos)
            stats["games"] += 1
            stats["value"] += residual + F.threat(t.get("ps", {}).get(side, {}).get(pid, [0]*4))
            saves = t.get("st", {}).get(side, {}).get("saves")
            if stats["role"] == "keeper" and saves is not None and not (t.get("ps", {}).get(side, {}).get(pid) or [0])[-1]:
                stats["saves"] += saves
                stats["faced"] += saves + ga


def features(m, t, h, a, forms, players, confirmed):
    row = {"elo": h["elo"] - a["elo"]}
    for prefix, side, team, snap in (("h", "home", m["hid"], h), ("a", "away", m["aid"], a)):
        xi = [v[0] for v in t.get("xi", {}).get(side, [])] if confirmed else []
        data = forms[team].side(side, m["date"], snap["pred_xi"], xi, players)
        for key in ("rest", "load14", "xg_for", "xg_against", "press", "poss", "keep", "gf", "ga"):
            data[key] = snap.get(key)
        data.update(snap.get("table") or {})
        row.update({prefix + "_" + k: v for k, v in data.items()})
    return row


def bayes(row):
    home = (row["h_venue_for"] + row["a_venue_against"]) / 2
    away = (row["a_venue_for"] + row["h_venue_against"]) / 2
    return [float(skellam.sf(0, home, away)), float(skellam.pmf(0, home, away)), float(skellam.cdf(-1, home, away))]


def dataset(matches, tactics, wanted):
    forms, players, state = defaultdict(Form), defaultdict(lambda: defaultdict(float)), {}
    rows = []
    for m, h, a in F.walk(matches, tactics, state, stable=True):
        t = tactics.get(m["id"], {})
        if min(h["n"], a["n"]) >= 5 and m.get("finish") == "FT":
            confirmed = all(len(t.get("xi", {}).get(s, [])) == 11 for s in ("home", "away"))
            x = features(m, t, h, a, forms, players, confirmed)
            rows.append((m, x, int(m["hs"] <= m["as"]) + int(m["hs"] < m["as"])))
        expected = 1 / (1 + 10**((a["elo"]-h["elo"]-F.ELO_HOME)/400))
        residual = (1 if m["hs"] > m["as"] else .5 if m["hs"] == m["as"] else 0) - expected
        forms[m["hid"]].record(m, t, "home", m["hs"], m["as"], residual, players)
        forms[m["aid"]].record(m, t, "away", m["as"], m["hs"], -residual, players)
    upcoming = {}
    for m in matches:
        if m["id"] not in wanted or m.get("hs") is not None:
            continue
        table = state["tables"].get((m["league"], m.get("season")))
        snaps = []
        for tid in (m["hid"], m["aid"]):
            team = state["teams"][tid]
            snap = F.snapshot(team, m["date"], state["players"], stable=True)
            if table and F.comp_type(m["league"]) == 0:
                snap["table"] = table.context(tid)
            snaps.append(snap)
        t = tactics.get(m["id"], {})
        upcoming[m["id"]] = features(m, t, *snaps, forms, players, bool(t.get("c")))
    return rows, upcoming


def matrix(rows, keys):
    return np.asarray([[r.get(k) for k in keys] for r in rows], dtype=float)


def trees(train, test, omit=()):
    import lightgbm as lgb
    from catboost import CatBoostClassifier
    keys = sorted(set().union(*(r.keys() for _, r, _ in train)))
    keys = [k for k in keys if k[2:] not in omit]
    x = matrix([r for _, r, _ in train], keys)
    y = np.array([v for _, _, v in train])
    target = matrix(test, keys)
    light = lgb.LGBMClassifier(n_estimators=120, num_leaves=12, learning_rate=.04,
                               min_child_samples=80, reg_lambda=8, n_jobs=2, verbosity=-1, random_state=7)
    cat = CatBoostClassifier(iterations=120, learning_rate=.06, depth=5, l2_leaf_reg=8,
                             random_seed=7, thread_count=2, verbose=False, allow_writing_files=False)
    lp = light.fit(x, y).booster_.predict(target, num_threads=2)
    cp = cat.fit(x, y).predict_proba(target, thread_count=2)
    return [dict(lightgbm=l.tolist(), catboost=c.tolist(), bayes=bayes(r)) for l, c, r in zip(lp, cp, test)]


def archive():
    matches = {m["id"]: m for file in ("analyst/history.json", "engine/matches.json")
               for m in json.loads((ROOT / file).read_text())}
    return list(matches.values()), json.loads((ROOT / "analyst/tactics.json").read_text())
