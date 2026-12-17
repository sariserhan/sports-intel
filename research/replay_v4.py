"""Price-free tree diagnostics, holding out 2026. Use --ablate for leave-one-group-out fits."""
import json
import sys
import numpy as np

from analyst.v4_features import archive, dataset, trees, ROOT
from sportsintel.blend import log_losses, week_interval

GROUPS = {
    "opponent_form": {"form", "venue_form"},
    "venue_goals": {"venue_for", "venue_against"},
    "workload": {"rest", "load14", "minutes14"},
    "table": {"gap_fourth", "gap_top", "gap_drop", "rank", "ppg", "progress"},
    "tactics": {"tactics", "press", "poss"},
    "lineup": {"chemistry", "keep", "rotation"},
    "player_quality": {"keeper", "defence", "midfield", "attack", "replacement", "save_rate"},
}


def run():
    from datetime import datetime
    rows, _ = dataset(*archive(), set())
    train = [r for r in rows if r[0]["date"] < "2026-01"]
    test = [r for r in rows if r[0]["date"] >= "2026-01"]
    preds = trees(train, [r[1] for r in test])
    out = [dict(key=m["id"], kickoff=m["date"], league=m["league"], result=y, models=p)
           for (m, _, y), p in zip(test, preds)]
    (ROOT / "out").mkdir(exist_ok=True)
    (ROOT / "out/v4-replay.json").write_text(json.dumps(out))
    print(len(train), len(test), flush=True)
    if "--ablate" in sys.argv:
        y = np.array([r[2] for r in test])
        weeks = np.array([datetime.fromisoformat(r[0]["date"]).strftime("%G-%V") for r in test])
        results = {}
        for name, keys in GROUPS.items():
            reduced = trees(train, [r[1] for r in test], omit=keys)
            results[name] = {}
            for expert in ("lightgbm", "catboost"):
                full = log_losses(np.array([p[expert] for p in preds]), y)
                fewer = log_losses(np.array([p[expert] for p in reduced]), y)
                delta = full - fewer
                results[name][expert] = dict(change=float(delta.mean()), interval=week_interval(delta, weeks))
            print(name, results[name], flush=True)
        (ROOT / "out/v4-ablation.json").write_text(json.dumps(results, indent=2))


if __name__ == "__main__":
    run()
