# Football V4 and Model performance

V4 runs alongside [V3 and V3.1](MODEL_V3.md). The dashboard displays experimental forecasts beside production results. Test slips never change the production board, the Analyst forecast or the registered betting studies. See the [ScoreVane publishing contract](SCOREVANE_V4.md). It uses the same matched 1X2 games as V3.1 and requires an ESPN fixture with the same kickoff. An absent Dixon-Coles estimate is omitted. No automatic promotion is configured.

## Getting the dashboard

Open Model Performance in Sports Intel for the forward comparison. For a standalone copy after a successful daily or midday V4 step, download the model-performance artifact from GitHub Actions and open performance.html. The standalone page contains aggregate results only. Select a model and league to see accuracy, log loss, Brier score, streaks and calibration. The strongest leagues by log loss appear first within each sample-size group. Compare models on the same coverage. A streak is ordered by kickoff then fixture key, including simultaneous kickoffs.

The timing table shows coverage at each checkpoint and matched comparisons on the subset with all four timed observations. The binary markets table compares V3.1 goal forecasts on their own samples. The selection table separates eligible and held-back V4 results. No rows appear until real forecasts settle.

For a local replay from the existing engine and Analyst archives, activate the research environment and run these commands from the repository root.

```sh
python -m pip install -r research/requirements.txt
python research/replay_v4.py --ablate
python research/performance.py --replay
```

Open research/out/performance-replay.html. The replay holds out 2026, updates team histories chronologically and trains the two trees once on earlier years. It uses recorded lineups where available. It cannot reproduce what was known at each pre-match checkpoint. No archived Model, Analyst, V3.1 or consensus is substituted into the V4 pool.

## Models and inputs

- LightGBM and CatBoost learn separate three-outcome distributions. The Bayesian model shrinks venue-specific scoring and conceding rates toward a six-game Gamma prior, then computes a goal-difference distribution from the two Poisson means.
- V4 pools log probabilities. Starting weights are 60% V3.1, 10% each for the new trees, 6% Analyst, 5% original Model, 5% Dixon-Coles and 4% Bayesian. Each settlement records the miss or hit, surprise and each model's loss relative to consensus. Future weights adapt to past losses against V3.1, giving extra weight to the same league and lineup status. V3.1 already includes prices, so this ensemble is market-aware.
- Team features include result minus Elo expectation, home and away form, days of rest, congestion, formation changes, chances, season progress and gaps to the top, fourth and bottom places. Fourth place is a consistent proxy for qualification pressure. It does not encode each competition's qualification rules or a team's intentions.
- Player inputs include prior attacking contribution and team performance by position, expected versus actual starter value, shared starts, rotation and reported minutes over 14 days. A goalkeeper's save rate uses team saves and goals conceded in starts without a recorded substitution. These are proxies, not tracking data. Missing minutes are never replaced with assumed minutes.
- An exact, unique club alias match can supply the start date of a current coach and home ground coordinates from Wikidata. Distance is the great-circle distance between club grounds, not a measured route. A coach is recent for 45 days. ESPN summary weather fields and referee assignments are optional. Referee history needs 20 earlier games. A regularized correction only uses context fields after 100 nonconstant observations per field. Coverage depends on the feeds and earlier archives have gaps.

## Timing and slip rules

The daily and midday jobs run research/model_v31.py then research/model_v4.py. They use the daily-collection queue, separate Actions caches and atomic ledger writes. V4 saves the latest forecast actually issued before kickoff, plus the first confirmed lineup and snapshots in these lead-time windows.

| Target | Minutes remaining |
| --- | --- |
| 24 hours | 1,440–1,560 |
| 6 hours | 360–420 |
| 60 minutes | 60–90 |
| 15 minutes | 15–30 |

Automatic ten-minute checks are disabled to conserve database transfer. The manual checkpoint workflow requires V4_TIMED_REFRESH set to true. It checks the ledger once and dispatches the existing midday job for missing windows or pending lineups in the last hour. It needs Actions write access to dispatch. Enabling it can increase runner minutes, feed traffic and dashboard refreshes. Schedule latency can leave gaps. Missed windows stay missing. A new forecast can reuse a valid earlier quote. No new paid feed is required.

Test selections inherit the dashboard checks and V3.1 exclusions. V4 holds back pick disagreements, confidence below 55%, entropy above 1 nat and source spreads over 20 percentage points. It selects up to three games within 24 hours using forecasts at most six hours old. It excludes repeated teams, repeated leagues and same-day league pairs with absolute correlation of daily favourite errors at least 0.4 across 30 shared dates. Multiplying the remaining probabilities assumes independence. Residual dependence and forecast error can still affect the result.

The latest local selection is research/out/v4-slip.json. The Actions summary shows the size and estimated joint probability only. Raw ledgers, model inputs and replay rows stay out of Git. Cache eviction can restart an evaluation. Check the Actions summary for reset notices and avoid pooling separate runs.

## Local replay results

This archive had 29,010 training games and 11,159 full-time test games from January 1 through December 6, 2026. Games needed at least five earlier appearances per team. This is a different sample from the priced V3.1 replay. The market-aware V4 ensemble still requires forward validation.

| Standalone model | Accuracy | Log loss |
| --- | ---: | ---: |
| LightGBM | 51.13% | 0.9983 |
| CatBoost | 51.16% | 0.9996 |
| Bayesian goals | 47.11% | 1.0424 |

Each row below compares the full model with a retrained model that omits one input group. Negative changes mean including the group improved log loss. Parentheses show 95% intervals from resampling calendar weeks. These are exploratory comparisons across multiple groups.

| Input group | LightGBM change | CatBoost change |
| --- | ---: | ---: |
| Opponent form | -0.00018 (-0.00056 to +0.00020) | +0.00001 (-0.00080 to +0.00084) |
| Venue goals | +0.00048 (+0.00003 to +0.00094) | +0.00017 (-0.00052 to +0.00087) |
| Workload | -0.00046 (-0.00134 to +0.00033) | -0.00016 (-0.00089 to +0.00060) |
| Table | -0.00417 (-0.00620 to -0.00240) | -0.00424 (-0.00603 to -0.00260) |
| Tactics | -0.00050 (-0.00148 to +0.00044) | -0.00075 (-0.00152 to +0.00002) |
| Lineup | -0.00047 (-0.00127 to +0.00032) | -0.00001 (-0.00072 to +0.00072) |
| Player quality | -0.00093 (-0.00242 to +0.00055) | -0.00158 (-0.00282 to -0.00039) |
