"""V5 feature store. No current match statistics or retrospective XI in replay."""
from collections import defaultdict, deque
from datetime import datetime, timedelta
import gzip
import hashlib
import json
from pathlib import Path
from analyst import features as F
from analyst.v4_features import Form, ROOT, archive

OUT = ROOT / "out" / "v5"
VERSION = "5.1"
SEED = 57


def digest(obj):
    return hashlib.sha256(json.dumps(obj, separators=(",", ":"), sort_keys=True).encode()).hexdigest()


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    raw = json.dumps(obj, allow_nan=False, separators=(",", ":")).encode()
    tmp.write_bytes(gzip.compress(raw, compresslevel=2, mtime=0) if path.suffix == ".gz" else raw)
    tmp.replace(path)


def read(path, default=None):
    if not path.exists():
        return default
    return json.loads(gzip.decompress(path.read_bytes()) if path.suffix == ".gz" else path.read_bytes())


def at(s):
    t = datetime.fromisoformat(s)
    if t.tzinfo is None:
        raise ValueError("missing timezone")
    return t


def mean(a):
    return sum(a)/len(a) if a else None


class State:
    def __init__(self):
        self.teams = defaultdict(F.Team)
        self.forms = defaultdict(Form)
        self.players = defaultdict(lambda: defaultdict(float))
        self.history = defaultdict(lambda: deque(maxlen=18))
        self.leagues = defaultdict(lambda: deque(maxlen=500))
        self.tables = defaultdict(F.Table)

    def observe(self, m, t):
        h, a = m["hs"], m["as"]
        ids = m["hid"], m["aid"]
        ratings = [self.teams[i].elo for i in ids]
        expected = 1/(1+10**((ratings[1]-ratings[0]-60)/400))
        residual = (1 if h > a else .5 if h == a else 0)-expected
        self.leagues[m["league"]].append((h, a, sum(ratings)/2, abs(h-a)))
        stats = t.get("st", {})
        for i, side in enumerate(("home", "away")):
            tid, team = ids[i], self.teams[ids[i]]
            other = "away" if not i else "home"
            gf, ga = (a, h) if i else (h, a)
            delta = -residual if i else residual
            self.tables[m["league"], m.get("season")].add(tid, gf, ga)
            self.forms[tid].record(m, t, side, gf, ga, delta, self.players)
            team.elo += 20 * delta * min(2, 1+.25*max(0, abs(h-a)-1))
            team.n += 1
            team.last = m["date"]
            team.dates.append(team.last)
            st, opp = stats.get(side) or {}, stats.get(other) or {}
            if st and opp:
                for k, v in F.per_game(st, opp, gf, ga).items():
                    team.ew(k, v)
            team.ew("observed_xg", st.get("expectedGoals"))
            team.ew("observed_xga", opp.get("expectedGoals"))
            self.history[tid].append((gf, ga, ratings[1-i], delta))
            xi = {v[0] for v in t.get("xi", {}).get(side, [])}
            if len(xi) == 11:
                team.xis.append(xi)
            team.banned = {p for p, row in t.get("ps", {}).get(side, {}).items() if len(row)>5 and row[5]}
            if t.get("f", {}).get(side):
                team.formations.append(t["f"][side])

    def features(self, m, confirmed=None):
        lg, season = m["league"], m.get("season")
        home, away = self.teams[m["hid"]], self.teams[m["aid"]]
        if min(home.n, away.n) < 5:
            return None
        history = self.leagues[lg]
        n = len(history)
        x = dict(elo=home.elo-away.elo, absolute_gap=abs(home.elo-away.elo+60),
                 league_home=(sum(h-a for h,a,_,_ in history)+12)/(n+40),
                 league_rate=(sum(h+a for h,a,_,_ in history)+108)/(n+40),
                 league_draw=(sum(h==a for h,a,_,_ in history)+10)/(n+40),
                 league_strength=mean([v[2] for v in history]),
                 league_margin=mean([v[3] for v in history]), competition=F.comp_type(lg))
        for side, pre, team, opponent in (("home","h",home,away),("away","a",away,home)):
            tid = m[pre+"id"]
            rows = list(self.history[tid])
            expected, shape = F.predicted(team, stable=True)
            actual = [p[0] for p in (confirmed or {}).get("xi", {}).get(side, [])]
            if len(actual) != 11:
                actual = []
            f = self.forms[tid].side(side, m["date"], expected, actual, self.players)
            for k in ("tactics","rotation","chemistry","minutes14","keeper","defence","attack","midfield","save_rate"):
                f.setdefault(k, None)
            for k in ("press","poss","observed_xg","observed_xga","shots_for","sot_for"):
                f[k] = team.s.get(k)
            if team.s.get("shots_for"):
                f.update(proxy_xg=team.s["xg_for"], proxy_xga=team.s["xg_against"],
                         quality=team.s["xg_for"]/team.s["shots_for"],
                         conversion=team.s["gf"]/team.s["shots_for"])
            table = self.tables[lg, season]
            if F.comp_type(lg) == 0:
                f.update(table.context(tid) or {})
                prior = self.tables.get((lg,season-1)) if isinstance(season,int) else None
                if prior and len(prior.t) >= 10:
                    f["new_to_league"] = int(tid not in prior.t)
            similar = [r[3] for r in rows if abs(r[2]-opponent.elo)<75]
            f.update(schedule=mean([r[2] for r in rows[-8:]]), similar=mean(similar),
                     attack_delta=mean([r[0] for r in rows[-4:]])-mean([r[0] for r in rows]),
                     defence_delta=mean([r[1] for r in rows[-4:]])-mean([r[1] for r in rows]),
                     draws=mean([r[0]==r[1] for r in rows]), depth=len(set().union(*team.xis)) if team.xis else None,
                     rest=min(30,F.days(team.last,m["date"])), load14=sum(F.days(d,m["date"])<=14 for d in team.dates),
                     suspended_proxy=len(team.banned), back3=(F.shape(shape) or {}).get("back3") if shape else None)
            if actual:
                missing = sorted(set(expected)-set(actual))
                f["missing_value"] = sum(self.players[p]["value"]/(10+self.players[p]["games"]) for p in missing)
                f["keeper_changed"] = int(any(self.players[p]["role"]=="keeper" for p in missing))
                if shape and (confirmed or {}).get("f", {}).get(side):
                    f["shape_changed"] = int(shape != confirmed["f"][side])
            x.update({pre+"_"+k:v for k,v in f.items() if v is not None})
        x["expected_total"] = sum(x[p+"_"+k] for p in "ha" for k in ("venue_for","venue_against"))/2
        return x


def build(matches, tactics, cache=None, cutoff=None):
    # Allow four hours for FT. Never use the target game's tactical file to form a replay row.
    games = sorted((m for m in matches if m.get("finish")=="FT" and m.get("hs") is not None
                    and m.get("as") is not None and (not cutoff or at(m["date"])+timedelta(hours=4)<=cutoff)),
                   key=lambda m:(at(m["date"]),m["id"]))
    try:
        old = read(cache, {}) if cache else {}
    except (OSError, ValueError, EOFError):
        old = {}
    state, queue, rows = State(), deque(), []
    fingerprint = digest([VERSION, Path(__file__).read_text(), Path(F.__file__).read_text(),
                          (ROOT/"analyst/v4_features.py").read_text()])
    reused = 0
    for m in games:
        t = tactics.get(m["id"], {})
        now = at(m["date"])
        while queue and queue[0][0] <= now:
            _, game, info = queue.popleft()
            state.observe(game, info)
        fingerprint = digest([fingerprint,m,t])
        entry = old.get(m["id"])
        if entry and entry[0]==fingerprint:
            x = entry[1]
            reused += 1
        else:
            x = state.features(m)
        old[m["id"]] = [fingerprint,x]
        if x:
            rows.append((m,x, int(m["hs"]<=m["as"])+int(m["hs"]<m["as"])))
        queue.append((now+timedelta(hours=4),m,t))
    for _, m, t in queue:
        state.observe(m,t)
    if cache and (reused<len(games) or len(old)!=len(games)):
        save(cache, {m["id"]:old[m["id"]] for m in games})
    return rows, state, dict(fingerprint=fingerprint, finished=len(games), eligible=len(rows), reused=reused)


if __name__ == "__main__":
    rows, _, audit = build(*archive(), OUT/"features.gz")
    print(audit, len(set(m["league"] for m,x,y in rows)))
