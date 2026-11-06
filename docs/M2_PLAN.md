# M2 implementation plan

*Superseded by the M2 brief. Kept as a record. Outcome: `docs/M3_READINESS.md`.*

M1 stores results with provenance. M2 adds evidence and the first honest baseline. Each step ends in a gate; nothing is claimed past a failed gate.

## Decisions needed first

1. Create the Neon branch for the contract (`CONTRACT.md`), or choose otherwise.
2. Get a lawyer's view on commercial use, Football DataCo especially. Until then commercial stays blocked, and M2 is research only.
3. Choose hosting for this database and scheduler. M1 is local.

## 1. Run on real data

- Point the contract at the branch and re-run identity resolution against production's catalogue.
- Schedule daily runs of `ingest:leaguecred`, `ingest:openfootball`, `resolve:teams`, and `status`, and alert when `status` exits non-zero.
- Make `status` report the age of LeagueCred's data. It currently reports when the contract was read, which looks fresh even on an old copy.

**Gate:** seven consecutive daily runs succeed with $0 recorded.

## 2. Fix the known ingestion gaps

| Gap | Change |
| --- | --- |
| openfootball was last updated 2026-09-22 | Check whether the upstream country repositories are fresher. If the source stays stale, do not switch to a blocked source; report the gap |
| A parser change cannot be applied to stored bytes | Add `reparse`, writing new rows under a new `parser_version` |
| A fixture removed upstream is invisible | Write a tombstone observation |
| A renamed team changes natural keys | Link old and new keys through aliases before writing a tombstone |
| LeagueCred merges and deletes ids | Detect ids that vanish between snapshots and raise them for review |
| 244 team names unresolved | Review those LeagueCred does have, and leave clubs it lacks unresolved |
| Commit dates are all recent | Walk git history so `known_at` reflects when a fact first appeared |

**Gate:** `replay:verify` shows zero mismatches across a parser version change.

## 3. Make backtests possible

The prediction trigger rejects inputs with `known_at` after the feature cutoff. Backfilled rows have 2026 commit dates, so no historical backtest can pass it. That is correct behaviour for live data and wrong for history.

Add an explicit `result_available_at`, derived conservatively from the match date, with one policy documented and tested. Backtests use it, and forward predictions keep using `known_at`. Do not weaken the existing trigger.

**Gate:** a test proves a result cannot feed a prediction for its own match or an earlier one.

## 4. Player identities, from Wikidata

Add an adapter with a descriptive User-Agent and the published query limits. Store identities in `players`, map through `provider_aliases`, and never fuzzy-match.

**Gate:** a sampled review of mapped players, with the error rate reported.

## 5. Decide on the `-full` files

`en.1-full`, `de.1-full` and `at.1-full` for 2025-26 carry lineups, goals, bookings, substitutions, and UTC offsets. That could provide real availability signals.

**Their origin is unclear.** They use `Regular Season - 1`, which matches API-Football's round format, so they may be derived from a provider whose terms were not readable. CC0 cannot waive rights the compilers never held. Find their origin before ingesting them.

**Gate:** origin documented, or the files stay out.

## 6. News metadata, from GDELT

Store URL, publisher, title, language, and time, with the required attribution. Do not fetch or store article bodies.

**Gate:** coverage measured per league, including how many matches have no evidence at all.

## 7. Availability and odds: expect gaps

No free, permitted source for injuries or odds was found. Do not fill them by inference.

- Availability can hold bookings-derived suspensions if step 5 clears, labelled as derived.
- For odds, ask Football-Data.co.uk's owner in writing. Without permission, M2 has no market benchmark, and reports must say so.

## 8. First baselines

Train only through `usable_results(…, 'ml_training')`.

1. Fix the metrics before running anything: log loss, Brier score, calibration.
2. Compare against always-home, base rates, then Elo, then a Poisson goals model.
3. Use walk-forward splits by date, never random splits.
4. Exclude awarded and result-missing matches.
5. Record forward predictions in `prediction_records` before kickoff.

**Gate:** results are reported with sample sizes and confidence intervals. Without a market benchmark, no statement about beating bookmakers or making a profit can be made.

## Not in M2

Betting advice, public predictions, any paid API, and any commercial use.
