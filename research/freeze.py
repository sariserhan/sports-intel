"""Writes the frozen config from development results, and prints its hash."""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys


def main(development: str, output: str) -> None:
    with open(development) as handle:
        results = json.load(handle)
    code_ref = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    frozen = {"code_ref": code_ref, "configs": results["configs"], "selection": {market: entry["chosen"] for market, entry in results["selection"].items()},
              "first_prediction": "2012-07-01", "gbm_first_refit": "2015-07-01"}
    text = json.dumps(frozen, indent=1, sort_keys=True)
    with open(output, "w") as handle:
        handle.write(text + "\n")
    print(hashlib.sha256(text.encode()).hexdigest())


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
