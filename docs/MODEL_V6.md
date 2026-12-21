# V6 soccer forecasts

V6 is ScoreVane’s primary soccer forecast on covered fixtures. Daily collection and midday refresh run `python -m v6.publish` before publication using a copy of the learning history. The publisher checks the fixture, kickoff and V4 issue time, and retains published V6 and V5 core probabilities in the encrypted transfer cache for up to 120 days. The public comparison scores only completed fixtures with all three versions. When coverage is missing, the site names the available forecast. Slip and paper selection rules are unchanged.

The separate evaluation workflow owns learning history and can record additional lineup checkpoints. The [machine-readable report](v6-results.json) contains aggregate historical results. The [evaluation workflow](https://github.com/sariserhan/sports-intel/actions/workflows/v6.yml) produces separate forward results.

## Historical results

The replay covered 11,132 regulation-time matches in 48 competitions from January 1 to December 6, 2026. On those fixtures V6 made 5,712 correct first choices against 5,665 for the V5 core. The difference was 0.42 percentage points. A paired calendar-week bootstrap with 3,000 resamples gave a 95% interval of +0.06 to +0.77 percentage points. V6 had lower log loss in three quarters and 29 competitions. Small league samples make individual rankings unstable.

| Price-free model | Correct | Log loss | Brier | Calibration error |
| --- | ---: | ---: | ---: | ---: |
| V5 core | 50.89% | 0.99576 | 0.59651 | 0.79% |
| Goal model | 51.27% | 1.00416 | 0.60001 | 1.69% |
| Matchup tree | 51.10% | 0.99351 | 0.59541 | 0.73% |
| Draw component | 51.30% | 0.99385 | 0.59569 | 1.51% |
| V6 core | 51.31% | 0.99435 | 0.59547 | 1.32% |
| V6 temperature scaling | 51.31% | 0.99413 | 0.59538 | 0.83% |

Lower log loss, Brier score and calibration error are better. The paired V6 minus V5 log loss interval was −0.00225 to −0.00054. The matchup tree alone had the lowest loss. Its difference from V6 was inconclusive. Temperature scaling was investigated after seeing the initial replay. It preserves the order of outcomes. All findings are exploratory because the archive has been used for development before. No replay result measures the complete live V4 ensemble, the live market overlay or the benefit of late team news.

V6 assigned 23.92% to draws on average. The observed rate was 23.88%. It ranked one draw first and missed it. A separate exploratory flag for draw probabilities of at least 30% identified 325 matches, 116 of which were draws. This covered only 4.36% of all draws. The flag does not change the predicted result. Among 1,183 V6 forecasts at 65% confidence or higher, 76.67% were correct. That subset had a 4.88 percentage point calibration error. These numbers do not establish profitability.

## Method

Each quarter starts with an expanding training history. Results enter team state after a four-hour delay. The archive has 43,941 finished matches, with 40,055 eligible after warmup. Each replay row uses projected lineups based on earlier starts. Players returning from suspensions and tactical changes can make projections inaccurate.

The goal model shares coefficients across home and away teams. It estimates two scoring rates with regularized Poisson regression and converts their difference to three outcomes. Separate LightGBM classifiers learn three outcomes and draw probability. They use attacking strength against opposition defense, pressing against possession, workload, rest, lineup continuity and shot quality. V5 contributes its own price-free probabilities. A chronological validation block of up to 3,600 matches scores the four sources. Weights partially pool league, rating gap and expected scoring conditions toward global losses. The calibration experiment estimates a temperature from the final third of validation with weights from the earlier portion.

The availability audit found both teams' shot-quality estimates in 34,457 eligible rows and recorded per-player minutes in zero. Provider xG was absent in this archive. The collector now retains expectedGoals when supplied. Observed xG and shot-derived estimates are separate fields. Availability of real xG and recent minutes needs checking before drawing conclusions about their effects.

## Forward monitoring

Daily collection and midday refresh seal a snapshot with the project's authenticated private cache. A separate runner checks fixture key, ESPN ID, kickoff, market age and issue times. It trains from the snapshot, checks kickoff again after inference, and records first, matched, confirmed-lineup and latest forecasts. It accepts results only on the matching ID and kickoff. The shared V3 settlement feed supplies the outcome. These are private predictions with issue times, not receipts for public forecasts.

The price-aware pool starts with 45% V6 core, 40% consensus and 15% V4 when present. It learns from settled losses with extra weight for the league and lineup status. The matched report retains V4 comparisons from the same source refresh. The V5 comparator is the price-free core trained alongside V6. The optional V5 publisher stays independent. V6 tracking covers the subset that has market and Analyst coverage. Its live distribution can differ substantially from the broad archive.

Opening movement, injury and suspension signals, missing player impact, replacement strength, congestion, manager changes, travel, weather and referee history enter a separate correction. It requires at least 500 settlements, 150 nonconstant observations per field, and 300 earlier eligible training games. The last 150 rows must show a reduction in held-out loss beyond the correction's uncertainty threshold. Until then the correction is inactive. A confirmed XI can still change the base features. Missing source fields are never treated as verified availability.

Scheduled checks at minutes 08 and 38 of hours 10–21 UTC look for pending lineups. The job skips empty windows, checks up to 20 fixtures per run and reuses the latest market snapshot. It rejects started fixtures, stale markets, incomplete elevens and rescheduled games. GitHub scheduling delays can leave gaps. These checks have no database credentials and use no paid odds requests. The schedule does consume runner time and ESPN requests.

The aggregate artifact reports coverage and errors. Compare on the matched sample, monitor lineup coverage, check high-confidence calibration, and review the first 1,000 matched settlements against both V4 and consensus. Investigate league and confidence breakdowns before any public change. There is no automatic promotion. Set the repository variable V6_DISABLED to true to stop new V6 generation, input exports and evaluation. Each evaluation backs up the encrypted ledger as a 30-day artifact. On a cache miss, the workflow attempts to recover the latest main-branch backup and verifies it with the existing private cache reader. If no valid history is available, evaluation stops to prevent a silent restart.

## First 1,000 review

The review orders matched snapshots by kickoff and ESPN ID. It counts each fixture and kickoff once, keeping the latest eligible matched snapshot. A later lineup refresh cannot replace it. Only games that have kicked off enter this group. Missing results stay in the cohort, and delays over 48 hours raise a warning. Duplicate records also raise a warning. Resolve these warnings before interpreting the results.

The review table appears in the workflow summary when all 1,000 outcomes are available. The aggregate JSON keeps the review separate from all rolling comparisons. Compare both accuracy and probability quality against V4, V5 core and the same market snapshots. Negative V6 minus comparator log loss favors V6. Intervals are omitted below eight distinct UTC calendar weeks. The milestone triggers a review only.

## Data sources reviewed

- [StatsBomb Open Data](https://github.com/hudl/open-data) offers selected competitions for research and asks for attribution and a logo. A separate event-level study could check shot-quality estimates. The archive cannot supply current lineups across all competitions.
- [Football-Data](https://www.football-data.co.uk/data.php) provides historical odds and warns of stale Pinnacle observations since July 2025. Closing prices must stay out of earlier forecasts.
- [Open-Meteo](https://open-meteo.com/en/pricing) limits free access to non-commercial use. V6 retains the existing match feed for weather. No new service or subscription is enabled.

## Reproduction

Use the research environment with the pinned requirements, analyst history, tactics and engine match files. Compare the archive fingerprint before interpreting differences. Do not copy replay rows into the forward ledger.

```sh
cd research
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2
python -m pytest -q tests
python -m v6.replay
```

Replay writes research/out/v6/results.json. Forward evaluation uses python -m v6.forward with current V3 and V4 inputs. Add --lineups only for the separate live checkpoint. The workflow stores the private ledger encrypted and uploads aggregate metrics only.
