"""Exploratory replay only. Historical ESPN has one bookmaker and no frozen Model snapshots."""
import json
from pathlib import Path

import evaluate as E
import history

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / "out" / "v3-replay.json"


def examples():
    # The ratings model is a results-only proxy for the separate frozen production LightGBM.
    games = history.matches_all(json.loads((HERE.parent / "engine/matches.json").read_text()))
    tactics = json.loads((HERE / "tactics.json").read_text())
    odds = json.loads((HERE.parent / "engine/odds.json").read_text())
    rows = E.dataset(games, tactics)
    E.add_impact(rows, games, tactics)
    for name in list(E.SETS):
        if name not in ("ratings", "context", "confirmed"):
            del E.SETS[name]
    _, preds = E.run(rows, "2025-12", odds)
    for match, _, h, a in rows:
        gid = match["id"]
        if gid not in preds["ratings"] or match["finish"] != "FT":
            continue
        book = odds.get(gid)
        price = E.fair(book)
        if not price:
            continue
        confirmed = bool(h["xi_ids"] and a["xi_ids"])
        yield dict(league=match["league"], kickoff=match["date"], model=preds["ratings"][gid],
                   early=preds["context"][gid], analyst=preds["confirmed" if confirmed else "context"][gid],
                   confirmed=confirmed, market=price, opening=E.fair(book.get("open")) or price,
                   result=E.outcome(match))


if __name__ == "__main__":
    import sys
    if "--reuse" not in sys.argv:
        CACHE.parent.mkdir(exist_ok=True)
        CACHE.write_text(json.dumps(list(examples())))
    sys.path.insert(0, str(HERE.parent))
    from model_v3 import replay
    print(json.dumps(replay(json.loads(CACHE.read_text())), indent=2))
