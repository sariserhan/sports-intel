"""Flat one-unit simulation from first published observations only."""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
import clv
from value import row

OUT = Path(__file__).parent / "out"

def summarize(entries, closing, now):
    observations = []
    for entry in entries:
        kickoff = datetime.fromisoformat(entry["kickoff"].replace("Z", "+00:00"))
        found = datetime.fromisoformat(entry["found"].replace("Z", "+00:00"))
        if not found < kickoff <= now:
            continue
        game = closing.get(entry["id"])
        scored = clv.score(entry, game)
        # A missing closing price must not remove a finished game from ROI.
        if game and "won" not in scored:
            scored["won"] = clv.settle(entry, game["hs"], game["as"], game.get("finish"), entry["sport"])
        observations.append({**entry, **scored})
    return [row(group, subset) for group, subset in [
        ("baseline", observations),
        ("supported", [r for r in observations if r["rating"] in ("supported", "strong")]),
        ("strong", [r for r in observations if r["rating"] == "strong"]),
    ] if subset]

if __name__ == "__main__":
    log = OUT / "value_v2_log.json"
    entries = list(json.loads(log.read_text()).values()) if log.exists() else []
    closing = clv.fetch(list({e["id"]:e for e in entries}.values()), "--no-fetch" not in sys.argv) if entries else {}
    report = summarize(entries, closing, datetime.now(timezone.utc))
    (OUT / "value_v2_record.json").write_text(json.dumps(report))
    print(json.dumps(report))
