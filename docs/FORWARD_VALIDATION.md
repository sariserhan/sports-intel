# Forward validation

The frozen LightGBM and Elo models forecast upcoming matches, and those forecasts are scored later. This is the only clean test left, since the holdout has been used.

## Each daily run

1. **Collect** results, schedules, and news.
2. **Check freshness** per league, and record it.
3. **Forecast** fixtures in the next four days that pass the gates.
4. **Record** predictions. The first per model, match, and market stands.
5. **Settle** finished matches in separate rows.

## Gates

A fixture is forecast only if all of these hold. Otherwise a skip is recorded, with its reason.

| Gate | Rule | Skip reason |
| --- | --- | --- |
| Fresh league | Newest result within 10 days, and at least 90% of due matches have one | `stale_results` |
| Known date | The schedule gives a date | `no_fixture_date` |
| Known teams | Both teams have history | `team_without_history` |
| Before match day | The database refuses a forward prediction made on or after match day | Rejected |

A result that two feeds disagree on is left out of both forecasting and settlement, until they agree.

## What is frozen

The code and settings in `research/frozen_config.json`. LightGBM's weights refit every 182 days on fixed calendar dates, and Elo updates from each available result, as they did in the backtest. Nothing is tuned on forward results.

## What each prediction stores

Model version, code reference, the features used, training cutoff, data cutoff, league freshness at that moment, probabilities, and the time it was made. It cannot be edited.

## Reading the results

- **Small samples mean little.** Figures under 100 settled predictions are marked too few to read.
- **Scope changes with freshness.** Skipped leagues are absent, so compare like with like.
- **No market comparison exists yet.** Every prediction has a recorded gap until prices do.
- **Simulated returns stay empty without real prices.** The code returns nothing, rather than zero.

## Conditions before paper betting

All of these, as a separate decision:

1. A permitted price feed, recording prices before kickoff.
2. A pre-set rule for what counts as a bet, fixed before any results are seen.
3. A meaningful settled sample. A season across five leagues gives about 1,700 matches.
4. Calibration holding up on forward data.
5. Closing prices, or an honest statement that closing-line value cannot be measured.

Real-money betting and commercial launch need a further, separate validation decision.
