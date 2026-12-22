# NFL passing forecasts

**Keep Elo for the NFL Analyst.** The private comparison forecasts passing success for each offense and tests whether that improves winner probabilities. It has no effect on the dashboard, slip builder, staking, paper bettors or public site.

The Big Data Bowl analysis showed how much a receiver's release depends on the space a defender gives him. SportIntel applies the same principle to team performance. A short completion on third and long can tell a different story from the same gain on first down. The NFL results feed supplies those situations. It does not measure cushion. No Combine measurements, competition tracking data, player grades or Kaggle files enter this pipeline.

## Historical replay through December 22, 2026

The private NFL collector found 113,119 qualifying plays across 1,648 completed games starting in 2021. The first season provided training history. The 2022–26 comparison covers 1,119 decisions after both teams had played three games that season. Tied games contribute to later team history and are excluded from scoring. The 2026 season is incomplete.

| Passing success forecast | Mean absolute error in percentage points |
|---|---:|
| Season league average | 8.326 |
| Prior offense only | 8.059 |
| Offense and defense | 7.998 |
| Also adjust for down, distance and red zone | 7.988 |
| Also adjust for short and deep throws | 7.991 |

Both offenses receive equal weight over 2,238 team-games. The full adjustment reduced error by 0.335 percentage points relative to the league average, about 4.0%. The paired 95% interval was 0.205 to 0.468 points. Against the simple offense and defense comparison the reduction was only 0.007 points, with an interval from −0.023 to +0.038. The data support using team performance. They leave the added value of throw depth unresolved.

| Price-free winner model | Correct | Log loss | Brier score | Calibration error |
|---|---:|---:|---:|---:|
| Elo | 64.88% | 0.62506 | 0.21790 | 2.37% |
| Elo + raw passing | 64.43% | 0.62539 | 0.21813 | 2.76% |
| Elo + down, distance and red zone adjustment | 64.25% | 0.62538 | 0.21810 | 2.95% |
| Elo + full passing adjustment | 64.25% | 0.62545 | 0.21813 | 2.81% |

Elo picked 726 winners, compared with 719 for the fully adjusted model. Its estimated log-loss reduction from adding passing was −0.00039, with a 95% interval of −0.00293 to +0.00209. A separate exploratory check adding opponent-adjusted point margins to Elo and the passing model also fell short at 0.62617.

| Season | Games | Elo loss | Elo + full passing loss | Games with prices |
|---|---:|---:|---:|---:|
| 2022 | 235 | 0.62315 | 0.62294 | 235 |
| 2023 | 237 | 0.65840 | 0.65886 | 0 |
| 2024 | 237 | 0.59484 | 0.59843 | 0 |
| 2025 | 236 | 0.64308 | 0.63947 | 94 |
| 2026 | 174 | 0.59896 | 0.60111 | 174 |

On the **503 identical games with prices**, the historical market scored 0.59732 log loss, Elo 0.61787 and Elo with full passing adjustment 0.61711. Historical prices came from archived game summaries. Their availability at forecast time is unknown. The original two-season Analyst snapshot has a different history and 160 priced test games. Its recorded results remained unchanged.

This analysis is exploratory. The intervals resample Wednesday–Tuesday UTC weeks 5,000 times with the forecasts held fixed. They omit model selection and refitting uncertainty. Calibration error weights the absolute gap between observed home wins and mean forecasts in ten equal-width probability bins by bin size.

## How to read a matchup

- A success requires a passing touchdown or at least 50% of the required yards on first down, 70% on second and 100% on third or fourth. Sacks, incompletions, interceptions and lost fumbles on qualifying passes fail. Exclude spikes, penalties, nullified plays and entries without the required fields. Scrambles are outside this measure.
- Group plays by down, yards needed (1–3, 4–6, 7–10, 11+) and whether the snap was within 20 yards of the end zone. Use only explicit short or deep labels for the depth adjustment. Sacks and unlabeled plays keep the situation expectation. These labels describe the throw and cannot identify a receiver's coverage or route.
- Use earlier plays in that season to estimate league rates. Pool small groups toward their broader rate with 40 plays of prior weight. Compare each offense's successes and each defense's successes allowed with their corresponding expectations. Divide each difference by the play count plus 100 to shrink small samples. These weights are modeling choices.
- Add the offense and opposing defense adjustments to the league rate to forecast that team's passing success. The home-minus-away difference is one extra feature alongside Elo. All variants share the Analyst's scaling and logistic fit. Each month uses eligible games available by the first day of that month. Historical results enter the features two UTC dates after kickoff. Pregame comparisons use only observed finals and never use the target game's actual personnel, usage, throw mix, scores or prices as features.

## Quarterbacks, pass protection and defensive pressure

Pass protection showed the smallest winner log loss in the extended replay, with an uncertain advantage over Elo. Both picked 724 winners. The estimated reduction in log loss was 0.00047 with a paired 95% interval from −0.00642 to +0.00729. Protection improved log loss in 2022 and 2025 and lost ground in the other three seasons.

### Same-game historical comparison

The extended test requires a unique passing leader on each side. Three of the original test games had tied leaders, leaving 1,116 games. All models in this table use the same eligible training and evaluation rows. This changes the Elo comparison slightly from the first replay. On the subset of 502 priced games, the market scored 0.59800 log loss.

| Winner model | Accuracy | Log loss | Brier score | Loss on priced games |
|---|---:|---:|---:|---:|
| Elo | 64.87% | 0.62518 | 0.21798 | 0.61774 |
| Elo + passing context | 64.43% | 0.62561 | 0.21822 | 0.61698 |
| Elo + quarterback continuity | 63.98% | 0.62958 | 0.21983 | 0.62657 |
| Elo + pass protection | 64.87% | 0.62470 | 0.21769 | 0.61758 |
| Elo + pass rush | 64.16% | 0.62695 | 0.21891 | 0.62538 |
| Elo + all three additions | 64.70% | 0.63043 | 0.22035 | 0.63397 |
| Elo + all three and passing context | 64.78% | 0.63116 | 0.22073 | 0.63521 |

**Quarterback continuity.** Identify the leader in pass attempts across the last four games for that team this season, using three games in the first eligible week. Average the leader’s attempt share over the window with his share last game. This measures recent use. It cannot establish starting status. Over 2,232 team-games, last game alone predicted that player’s next attempt share more accurately than the average of both measures, with 13.14 versus 15.92 percentage points of mean absolute error. Using only last game in an exploratory winner fit still trailed Elo at 0.62861 log loss.

**Pass protection and pressure.** Measure sacks and quarterback hits separately, per 100 pass attempts plus sacks. Use events allowed by the offense and generated by the defense, each with its own volume and 100 plays of prior weight at the season league rate. Match the defense’s hits to the opposing offense’s opportunities. Keep the two event counts separate because they can overlap. Both are team measures. Quarterback decisions, coverage and blocking can all affect them. The box score cannot isolate individual linemen or count every hurry.

| Mean absolute error per 100 opportunities | League rate | Offense history | Defense history | Equal-weight matchup |
|---|---:|---:|---:|---:|
| Quarterback hits | 6.43 | 6.12 | 6.40 | 6.08 |
| Sacks | 4.01 | 3.92 | 4.11 | 3.93 |

The matchup improved hit-rate error over league average by 0.35 hits per 100 opportunities, with a 95% interval of 0.28 to 0.41. Its smaller gain over offense history alone had an interval from −0.03 to +0.10. Sacks showed the same uncertainty against offense history.

### Availability reports from December 22, 2026 onward

Old ESPN game summaries can contain present-day injury lists. The replay ignores those lists. The separate live comparison reads ESPN’s current league report before kickoff and matches the prior leader by team, player ID and quarterback position. The report must be from this season and less than six hours old. The player update must be dated within seven days, at least six hours after the previous kickoff, and no later than the report. Only the next fixture for each team qualifies. A missing, conflicting or stale listing stays unknown.

The experimental availability forecast sets that leader’s projected share to zero only for an explicit Out or Injured Reserve listing. It leaves the fitted model and all other workloads unchanged. The report keeps Questionable and Doubtful visible. An Active listing does not guarantee a start. The recorded status is a provider observation. The zero-share rule is an assumption under forward evaluation. Historical scores above measure continuity only.

The first local run recorded 16 upcoming games with prices and 15 usable listings among 32 passing leaders. One forecast changed. No outcomes were available at issue. The private report shows the latest daily snapshot for each game. The first and latest evaluations each score a game once. Review the coverage and the number of forecasts that changed before attributing a gain to availability.

## Run from the repository root

```sh
research/.venv/bin/python research/multi/nfl_shadow.py
research/.venv/bin/python research/multi/nfl_evaluate.py
```

The first command refreshes the NFL schedule and game summaries using the existing ESPN reader. It saves counts and prices locally, checks the clock after pricing, and records the first forecast per event, kickoff and pair of team IDs. New entries must be within eight days and before the kickoff's UTC date. The second command replays cached history offline. To collect without issuing forecasts, run `research/multi/nfl_data.py` with the same interpreter.

The private `research/out/nfl/` directory holds `upcoming.md`, `forward.json`, the first forecasts in `ledger.json` and the historical `replay.json`. Forward results match the exact teams and kickoff. A rescheduled fixture keeps the earlier entry unmatched. Missing pregame prices stay missing. Compare the future passing estimates with both raw matchup and league rates, and compare winner log loss with Elo and the market on identical fixtures. Promotion is manual.

The expanded replay lives in `units-replay.json`. Its own `units-ledger.json` records the first pregame snapshot per UTC date. `units-forward.json` separates first and latest forecasts. These additions leave `ledger.json` intact. The private files keep passer IDs, usage, timestamps and status labels. Medical narratives are discarded.

On private main-branch daily runs the workflow saves the comparison to the run summary after the existing publication steps. Its cache holds the game counts and both ledgers. A missing cache triggers a warning and starts a new forward history. The local ledger and the Actions cache are independent. Neither is committed to Git.
