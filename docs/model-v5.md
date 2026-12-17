# Sports Intel V5

V5 is an optional experimental soccer challenger. The production model, V3 family, V4, existing selections, placed bets and Pinnacle Value study have no dependency on its outputs. No production promotion path exists. Both workflow switches default to off. This release requires no database migration.

## How it works

1. `research/v5/features.py` reads the existing ESPN history, match and Analyst tactics archives. It advances team, player, league and table state in time order with a four-hour result delay. It reuses V4 Form and the Analyst team and table primitives. A rolling fingerprint invalidates the changed row and its successors. On a warm run the state is reconstructed in memory while expensive feature vectors are reused. This is incremental feature preparation, with full model fits on retraining.
2. `engine.py` fits global LightGBM and CatBoost, a binary draw tree, eligible local trees and Elo and Bayesian Poisson baselines. A time-separated validation tail sets component weights and chooses calibration. Training seed is 57. Native tree artifacts, coefficients, feature order and fingerprints are stored in compressed JSON. No Python pickle is loaded.
3. `forward.py` joins the prepared V3 ledger and existing V4, market and lineup snapshots by ESPN ID, fixture key and kickoff. It filters late and stale data, adds a live market overlay and records history, model explanations, risks and separate paper opportunities. `context.py` gates additional corrections on prior published settlements. The archive evaluation does not simulate these live layers.
4. `src/dashboard/v5.ts` validates the optional envelope. Private panels add a comparison table, history, reliability, player signals, shadow selections, separate model Value, performance and an opt-in slip comparison. The public site receives only the allowlisted section. The optional insert uses a savepoint before the final meta row. A failed insert rolls back the pointer and section together. Existing sections still publish.
5. After a successful site transaction, the publisher writes a local receipt. Only the same generation and keys in that receipt can enter the forward ledger. Its last pre-kickoff forecast is settled against the V3 result at identical fixture ID and kickoff. The paper return uses the first qualifying offer. A cache reset can lose forward evidence. Back up the encrypted state before a manual reset.

## Run locally

Use Python 3.14 with the pinned research requirements. Run from the repository root with the existing private archives available. No database connection is needed for these commands.

```sh
cd research
python -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
python -m v5.replay
python -m v5.report
python -m v5.train
python -m pytest -q tests
```

Replay needs `analyst/history.json`, `engine/matches.json` and `analyst/tactics.json`. The report also reads `out/v4-replay.json` and optionally the untimed `engine/odds.json`. If the V4 replay is absent, run `python replay_v4.py` first. Report generation updates `docs/v5-results.json`. The rest of the data stays in ignored `research/out/v5/`. Training does not need the replay results. The report is for display only.

For an already prepared, fresh `out/v3-shadow.json`, run `python -m v5.forward` after the V3.1 and V4 steps. This writes local files only. Existing publication consumes `site.json` when present and valid. Run `python -m v5.forward --commit` only after publishing to acknowledge the receipt. It is unrelated to Git. Do not use a replay as a forward ledger.

## Retraining and rollback

- `V5_EXPERIMENT=true` opts into the existing daily and midday queues. No new recurring workflow or polling is added. `V5_RETRAIN=true` also enables fitting with `python -m v5.train --auto`. The first hosted run needs both switches and the existing `INTEL_STATE_KEY` to bootstrap its encrypted cache. The default interval `V5_RETRAIN_DAYS` is 30 days, minimum one. Both switches can remain off indefinitely.
- A candidate needs 4,000 eligible matches. The last 1,000 are excluded from fitting and used for acceptance. It must beat the training-frequency baseline on log loss. The absolute Elo gap mean must shift by less than 0.75 training standard deviations. A replacement needs at least 200 common eligible matches after the incumbent cutoff and may trail by at most 0.005 log loss. Unchanged datasets skip fitting. These gates govern only the shadow pointer. A warning flags V5 trailing consensus by more than 0.02 log loss over 100 recent settlements.
- `out/v5/training.json` retains the last 100 decisions. `active.json` points to the current and previous hashed artifacts. Run `python -m v5.train --rollback` against the restored local state to swap them. A first fit has no previous artifact. To stop the hosted path, turn off both switches. On a persistent runner remove the optional local `site.json` from the publish path. The next clean publication omits V5. Existing published rows age out normally.
- `scripts/v5-cache.ts` encrypts features, current and previous artifacts, ledger and logs using the existing authenticated private cache implementation. Receipts, pending forecasts and site outputs never travel between runs. Cache restoration and shadow execution are optional steps with independent timeouts. No extra Neon reads are made by Python. The ten-minute V4 schedule stays disabled.

## Resource measurements

The local archive contained 43,941 finished matches. A warm run reused all 43,941 cached entries. Compressed features used 27,924,500 bytes and the accepted model used 576,238 bytes. Its validation log loss was 0.98614 versus 1.05440 for training frequencies. This is an internal acceptance check, separate from the walk-forward report. The experimental model was fitted locally only.

A single synthetic future fixture processed by the trained model with real replay aggregates produced 15,185 JSON bytes, 5,157 gzip bytes, 27 additional gzipped meta bytes and 3,882 additional private dashboard bytes. Total extra compressed bodies were 9,066 bytes per comparable publication, approximately 109 KB across twelve retained runs, before database row, index and backup overhead. Actual cost varies with games and history. The section insert reports `site.v5Bytes` in the existing publisher log. Unmodified readers never request the new part. A future reader would transfer its compressed size per uncached read. The extra database command also has protocol overhead counted in the existing dashboard wire meter. No production transfer, cloud CPU cost or billing was measured. No new paid services were used.

See [features](model-v5-features.md), [validation](model-v5-validation.md) and the [ScoreVane contract and handoff](model-v5-scorevane-integration.md).

A separate disposable PostgreSQL test with the small contract fixture stored 686 bytes for V5, sent 1,558 bytes to the database and received 70 bytes from it across the savepoint and insert. Hosted TLS and protocol overhead can differ. The publisher reports these counters as `site.v5Wire.sent` and `site.v5Wire.received` when socket metering is active. These bytes are already included in the existing command meter. No second charge is logged.

## Verification record

TypeScript type checking passed. The local suite passed 540 unit tests, 237 PostgreSQL integration tests and 205 Python tests. The integration suite used disposable local databases and included an intentional constraint failure on just the V5 insert. The remaining sections and original meta pointer survived. The separate sibling reader check passed on all eleven public tabs. No production migrations, deployment or push were performed.
