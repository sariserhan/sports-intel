"""Optional lightweight Actions gate. Only trigger a full refresh near a missing checkpoint."""
from datetime import datetime, timezone
import json
from pathlib import Path

WINDOWS = {"24h": (1440, 1560), "6h": (360, 420), "60m": (60, 90), "15m": (15, 30)}


def due(ledger, now):
    for item in ledger.values():
        last = item["last"]
        if "result" in last:
            continue
        lead = (datetime.fromisoformat(last["kickoff"].replace("Z", "+00:00"))-now).total_seconds()/60
        if any(low + 2 < lead <= high and name not in item["windows"]
               for name, (low, high) in WINDOWS.items()):
            return True
        if 30 < lead <= 60 and "lineups" not in item["windows"]:
            return True
    return False


if __name__ == "__main__":
    path = Path("research/out/v4-ledger.json")
    print("true" if path.exists() and due(json.loads(path.read_text()), datetime.now(timezone.utc)) else "false")
