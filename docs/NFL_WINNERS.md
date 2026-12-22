# NFL winner forecasts

**ScoreVane shows NFL blend alongside the existing predictions.** The blend changed very few picks in the historical replay. Calibrated odds continue to drive picks and slips. The Analyst and paper bettors keep their current models.

## ScoreVane publication

The daily and midday builds run `research/multi/us_predictions.py` before publishing. For an upcoming NFL board game, the script uses the same month's spread fit as the replay, the board's margin-free moneyline and its actual home handicap. The feed contains the resulting home win probability as `nflBlend`. The Predictions page displays both sides and ScoreVane reads the probabilities at full feed precision under the `NFLBlend` source for game pages and results. This path runs independently of the private research jobs.

A missing price, estimated handicap, unavailable historical fit, changed fixture or late reconstruction leaves the blend absent. The pregame log stops updating at kickoff. The new record excludes ties and counts only games with blend predictions. Compare models on shared fixtures because each source may cover different games.

## Results through December 22, 2026

The replay covers all 1,358 decided regular-season and playoff games in the 2022–26 snapshot. The 2026 season is incomplete. The original Analyst required three games of history for each side, leaving 239 decisions uncovered. The new private ratings cover all 239. ScoreVane can already show market prices early in a season.

### Games with three previous games per team

| Forecast | Correct out of 1,119 | Accuracy | Log loss |
|---|---:|---:|---:|
| Original Elo from 2021 | 726 | 64.88% | 0.625060 |
| Elo from 2006 | 719 | 64.25% | 0.623502 |
| Scoring margins | 720 | 64.34% | 0.627370 |
| Earlier spreads and results | 723 | 64.61% | 0.623506 |
| Average of original Elo and earlier-spread probabilities | 717 | 64.08% | 0.621358 |
| Archived moneyline | 763 | 68.19% | 0.595942 |
| Current spread alone | 765 | 68.36% | 0.596309 |
| Equal blend of moneyline and spread | 765 | 68.36% | 0.595818 |

Lower log loss means better probability estimates. The original Elo probabilities reproduce the [passing study](NFL_PASSING.md) exactly. The previous quarterback comparison excluded three of these games because of tied passing leaders, hence its 1,116 games and 64.87% baseline.

### Early games

| Forecast | Correct out of 239 | Accuracy | Log loss |
|---|---:|---:|---:|
| Historical early home win rate | 127 | 53.14% | 0.695424 |
| Scoring margins | 146 | 61.09% | 0.667870 |
| Earlier spreads and results | 144 | 60.25% | 0.668032 |
| Archived moneyline | 150 | 62.76% | 0.661295 |
| Current spread alone | 151 | 63.18% | 0.656382 |
| Equal blend of moneyline and spread | 151 | 63.18% | 0.658549 |

The scoring-margin model uses past scores and venue status without prices. It found 19 more winners than picking the home side. The paired 95% interval for that accuracy gain spans 3.33 to 13.03 percentage points. Its log-loss gain remains uncertain. The archived moneyline picked four more winners than the scoring-margin model.

### What the prices add

Across both groups the archived moneyline picked 913 of 1,358 winners (67.23%). The equal blend picked 916 (67.45%). It changed five picks and got four of them right. The spread alone picked exactly the same winners. The blend reduced log loss from 0.607444 to 0.606858. The paired 95% intervals span −0.07 to +0.56 percentage points for accuracy gain and −0.000710 to +0.001894 for log-loss reduction.

The usual scoring rule picks home at exactly 50%. Excluding six games with equal moneyline probabilities leaves one extra winner for the blend (913 versus 912). In the 2012–21 development sample of 2,202 priced games after the three-game minimum, it picked two fewer winners (1,473 versus 1,475) and reduced log loss from 0.604879 to 0.604743. Among later games with the same minimum, log loss improved in 2022 and 2023 and worsened in 2024, 2025 and 2026.

All historical price comparisons use archived quotes. Their availability at the time SportIntel would have issued each forecast is unknown. The archive does not establish an improvement over ScoreVane's calibrated predictions. The private daily comparison records those separately.

## Method

The private collector reads the [nflverse schedule maintained by Lee Sharpe](https://nflreadr.nflverse.com/reference/load_schedules.html) from [nfldata](https://github.com/nflverse/nfldata/blob/master/data/games.csv). It keeps completed games from 2006 onward, normalizes relocated franchises and converts Eastern kickoff times to UTC. For overlapping seasons starting in 2021, ESPN supplies the schedule, neutral-site flag and finals. A mismatch in event, date, sides or final score stops the comparison. The first snapshot contained 5,655 finals, including 1,648 shared with ESPN. The pipeline reads no competition files or historical injury lists.

- Models use single-feature logistic fits with the Analyst's training-only scaling. Monthly fits use results at least two UTC dates old on the first of the month. Matchup ratings update from earlier finals, with a minimum two-day gap between each team's kickoffs. Ties update team history and are excluded from winner scoring. Early games have their own fit using only past early games after one season of rating history.
- Each team starts at zero and retains half its rating between seasons. Home advantage is two points at non-neutral sites. For the independent rating, move the home team by 6% of the difference between actual and expected margin, capped at 21 points before multiplication. Move the visitor equally in the other direction.
- The second rating incorporates a game's spread only after that game ends. Use 25% of the gap between the spread and the prior rating difference including home advantage, plus 6% of the capped difference between actual margin and spread. A positive spread means the home team is favoured. This model uses prior market information.
- The price comparison removes the moneyline margin with the existing power method. A separate logistic fit without an intercept turns the signed spread into a home win probability. Train that conversion on earlier priced games meeting the three-game minimum. Average both probabilities equally. A missing line leaves the comparison unscored.
- These are exploratory results. Development included multiple choices of rating weights, game statistics, rest, calibration and blends. Later seasons had also been examined during the prior study. Intervals resample paired Wednesday–Tuesday weeks 5,000 times with the predictions fixed. They do not capture model selection or refitting uncertainty.

## Running and checking the experiment

From the repository root, run the following commands.

```sh
research/.venv/bin/python research/multi/nfl_winners.py --refresh
research/.venv/bin/python research/multi/nfl_ratings.py
cd research && .venv/bin/python -m pytest -q tests
```

The optional research workflow runs only in a private repository and uses the ESPN snapshot from the preceding NFL run. Public repositories skip these ledger steps. Its separate cache holds only `research/out/nfl/ratings-ledger.json`. Local and Actions histories are independent. A cache miss starts a new record and emits a warning. The local replay reuses `ratings-history.json` when all scheduled finals are present.

The ledger keeps the first forecast before the UTC game date for each exact fixture within eight days. Only each team's next game qualifies. The first complete, matched ScoreVane board quote gets its own entry if it arrives later. Matching requires the same sides, kickoff, moneyline and calibrated probabilities from a fresh build. Backfilled games are excluded. An independent ESPN quote never substitutes for the board in the ScoreVane comparison. Reschedules stay unmatched, and ties are counted separately.

Inspect `research/out/nfl/winners.md` for the private daily report, `ratings-forward.json` for pending and settled results, and `ratings-replay.json` for historical forecasts and paired intervals. The initial local run recorded 16 upcoming games with both ESPN prices. No current local board was available. All 16 forecasts were pending. The blend and moneyline picked the same side in all 16.
