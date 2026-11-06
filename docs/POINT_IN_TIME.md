# Point-in-time rules

These rules stop a model seeing the future. The database enforces them; they are not a convention.

## The three timestamps

| Field | Means | Example |
| --- | --- | --- |
| `source_published_at` | When the source says it published | A git commit date |
| `observed_at` | When this system received it | The moment of the ingest run |
| `known_at` | Earliest provable time it existed | The commit date, else `observed_at` |

`observed_at` is never rewritten. If it is lost, it cannot be recreated, which is why backups matter.

## Why two evaluation modes exist

Backfilled history has a 2026 `known_at`, even for a 2012 match. Strictly, the system did not know that result in 2012, so strict rules would give an empty training set. Pretending otherwise would be just as wrong for live data. So each mode has its own rule.

| | `historical_replay` | `prospective` |
| --- | --- | --- |
| Question | How would this have done in the past? | How is this doing now? |
| A result is usable once | `result_available_at` has passed | `known_at` has passed |
| Used by | `evaluation_kind = 'backtest'` | `evaluation_kind = 'forward_shadow'` |
| Evidence strength | Weaker | Stronger |

Reports must always name the mode. A backtest figure is never presented as forward performance.

## `result_available_at` (policy v1)

A result is available two full UTC days after its match date. That covers every timezone and a late finish, and it errs towards using less data.

## Rules the database enforces

Every prediction insert is checked. It is rejected if:

1. Its probabilities do not sum to 1.
2. The feature cutoff is after the prediction time.
3. An input was not available at the cutoff, under the mode's rule.
4. The cutoff is on or after the predicted match's day.
5. An input is the result of the predicted match.
6. A forward prediction is recorded on or after match day.

## Splits

- Use date-based walk-forward windows from `src/evaluation/splits.ts`. Never split randomly.
- The gap between training and testing must be at least two days.
- Everything from **2025-07-01** is the final holdout. `assertNoHoldout` stops selection work reaching it. Use it once, for the final M3 report.
- Fix metrics and baselines before looking at results.

## Known limits

1. **Corrections leak slightly.** `historical_replay` uses the latest recorded version of a result. A later correction therefore reaches a past training window. Results rarely change, so the effect should be small, but it is not zero. `prospective` does not have this problem.
2. **News has no deep history.** News collection began on 2026-11-06, so news features can only be evaluated prospectively from that date.
3. **Rule 5 needs a known fixture.** A prediction naming a fixture not on record skips rules 4 to 6. M3 should reject these outright. M1's test suite accepts them, so tightening it is a deliberate M3 change.
4. **Squad data is current only.** Wikidata memberships record today's squads, so they must not be joined to past matches without their own date qualifiers.

## Edit dates are not proof of knowledge

A Wikipedia revision time, or any later publication of a result, says when a page changed. It does not say when a fact became known. So:

- For Wikipedia rows, `known_at` is the revision time and is only a loose bound. It must never be used to show that something was known early.
- Prospective evaluation rests on `observed_at` and on `predicted_at`, which are times this system really recorded.
- A revision time is used in one way only: a schedule dated after the page already showed the result means the match moved, so that result is left out.
- Match dates come from a schedule, and a result from one feed never dates itself.

## Paper bets

Prices count only if `observed_at` is before the provider's stated kickoff and after the study was registered. The provider's kickoff is used here because schedules have no timezone. The database refuses any other bet. See `docs/PAPER_STUDY.md`.

## News timestamps

News claims never change a frozen model's probabilities. Per `docs/NEWS.md`: `prospective` uses `observed_at`. `historical_replay` may use the GDELT window in `known_at`. The article's own publish time is informational, since publishers can change it.
