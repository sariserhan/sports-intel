# Paper study: paper-1x2-v1

Simulated only. No money is staked, and nothing here is a recommendation.

**Rules hash:** `cde0b97ea3fd602f61220e8f0454ea6590b97786332be3f367fe8fe019aa6038`

The rules live in `src/paper/protocol.ts`, and the first run stores them with this hash in `paper_studies`. Any change fails the check, so a changed rule must be a new study.

**Paused since M5.1.** New decisions stop in the code and in a database trigger, recorded in `paper_study_status`. The rules, forecasts and 16 bets are unchanged, and those bets still settle. See `docs/M5_1_AUDIT.md`. Settlement needs a second source to agree: see `docs/MARKET_BENCHMARK.md`. That makes settling stricter, and changes no decision. Lifting the pause takes a recorded decision. Corrected rules would be a separate study, registered before use.

## Rules

| Rule | Value |
| --- | --- |
| Model | Frozen LightGBM, `m3-1` |
| Market | Full-time home, draw, away |
| Leagues | Premier League, La Liga, Serie A, Bundesliga, Ligue 1 |
| Prices | Recorded before kickoff, and after registration |
| Advantage | Model probability minus de-vigged consensus probability |
| Minimum advantage | 5 percentage points |
| Price taken | Median decimal odds across books |
| Consensus | Mean of each book's de-vigged probabilities, from at least 3 books |
| Selection | Highest positive expected value among qualifying outcomes, at most one a match |
| Timing | One decision per match, at the first run with both a forecast and prices |
| Stake | $10 simulated, flat |

**Registered 2026-11-06 18:32:00 UTC.** The first prices arrived at 19:54 UTC the same day, so no outcome existed when the rules were set.

**Two definitions were chosen for the study, not given in its brief:** the advantage is measured against the de-vigged consensus, and the price taken is the median across books. BetMGM is recorded and reported separately, because its soccer coverage is not yet known and a study that depended on it could end up with no bets. Decisions now exist, so changing a definition means a new study with a new cohort.

## What counts as a bet

Only a `bet` row in `paper_decisions`. A forecast with no observed price is not a bet. It gets no decision row, and it stays open until a price appears or kickoff passes.

These are excluded: matches with no forecast before kickoff, matches that began before registration, no price before kickoff, fewer than 3 complete books, and ambiguous or unmatched odds events.

The database enforces the timing and the stake itself, so a code fault cannot place a late bet.

## The first 180 forecasts

They stay as recorded. Prices observed later may be stored beside them. Matches played before prices exist never become bets, so those forecasts test the model and not the betting rule.

## Reading the first decisions

36% of priced matches qualified, at a mean price of 5.15 and a stated expected value of about 31%. No real market offers that. A bet here means the model disagrees with about 30 bookmakers, which usually means the model is wrong. The rules stay frozen so the test stays honest, but expect this cohort to lose money unless results show otherwise.

## Reading results

Probability accuracy and betting results are reported separately. About 13,800 bets are needed to separate a 2% edge from zero, so a small positive ROI proves nothing.
