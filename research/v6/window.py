"""Cheap scheduling hint only. Inference checks authenticated data again."""

import json
from datetime import datetime, timezone
from pathlib import Path


def due(ledger, now):
    for item in ledger.values():
        g = item["last"]
        lead = (datetime.fromisoformat(g["kickoff"].replace("Z", "+00:00")) - now).total_seconds() / 60
        if 12 < lead <= 68 and not g["confirmed"] and "result" not in g:
            return True
    return False


if __name__ == "__main__":
    path = Path("research/out/v4-ledger.json")
    raise SystemExit(
        0 if path.exists() and due(json.loads(path.read_text()), datetime.now(timezone.utc)) else 1
    )
