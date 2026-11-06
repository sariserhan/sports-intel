# Paper study: paper-1x2-v1

Simulated only. No money is staked, and nothing here is a recommendation.

**Rules hash:** `cde0b97ea3fd602f61220e8f0454ea6590b97786332be3f367fe8fe019aa6038`

The rules live in `src/paper/protocol.ts`, and the first run stores them with this hash in `paper_studies`. Any change fails the check, so a changed rule must be a new study.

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

**Two definitions were chosen for the study, not given in its brief:** the advantage is measured against the de-vigged consensus, and the price taken is the median across books. BetMGM is recorded and reported separately, because its soccer coverage is not yet known and a study that depended on it could end up with no bets. If you prefer different definitions, register a new study before prices start, since no decision exists yet.

## What counts as a bet

Only a `bet` row in `paper_decisions`. A forecast with no observed price is not a bet. It gets no decision row, and it stays open until a price appears or kickoff passes.

These are excluded: matches with no forecast before kickoff, matches that began before registration, no price before kickoff, fewer than 3 complete books, and ambiguous or unmatched odds events.

The database enforces the timing and the stake itself, so a code fault cannot place a late bet.

## The first 180 forecasts

They stay as recorded. Prices observed later may be stored beside them. Matches played before prices exist never become bets, so those forecasts test the model and not the betting rule.

## Reading results

Probability accuracy and betting results are reported separately. About 13,800 bets are needed to separate a 2% edge from zero, so a small positive ROI proves nothing.
