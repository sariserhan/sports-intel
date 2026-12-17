# V5 historical evaluation

**Recommendation — remain experimental.** On 11,132 matches V5 had 50.89% top-choice accuracy, with a 95% week-bootstrap interval of 49.98%–51.78%. The probability forecasts improved on the archived V4 tree components by log loss. Winner accuracy did not improve. The V5 global and local LightGBM component alone scored slightly better than the ensemble. A single untimed sportsbook reference also scored better on its subset.

## Audit and exclusions

The original V4 component replay contains 11,159 unique fixture IDs in 48 competitions, from January 1 through December 6, 2026. The merged archive had 43,941 FT results, with 40,055 eligible after feature warmup across all years. V5 matched 11,132 test fixtures by ID, kickoff, league and outcome, 99.76% of the earlier set. The other 27 did not meet the stricter FT history and four-hour embargo criteria. No duplicate IDs were added. The historical sample includes 48 competitions and is broader than the supported live market overlap.

Expanding quarterly origins used 28,923, 32,454, 34,840 and 37,264 prior rows. Test counts were 3,531, 2,386, 2,425 and 2,790. Within each quarter team histories advanced after the embargo while fitted models were fixed. Component weights and calibration used earlier validation periods. Each ablation refitted that same pipeline without its group. The V4 component archive used a single pre-2026 fit and historical starting XIs where recorded. V5 used projected lineups. These differences prevent attributing the entire paired change to architecture.

Each score uses the three outcomes in home, draw, away order. Accuracy is the top choice. Per-class accuracy is recall conditional on the actual outcome. Brier is the summed squared error across all three outcomes. ECE is the count-weighted absolute gap between top probability and accuracy in 10-point bins. Log loss uses natural logs. Intervals resample calendar weeks with replacement, 2,000 draws for paired loss and 3,000 for accuracy. The comparisons are exploratory, with no multiple-testing adjustment.

## Price-free replay

| Model or group | N | Accuracy | Log loss | Brier | ECE | Home recall | Draw recall | Away recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V5 | 11132 | 50.89% | 0.99576 | 0.59651 | 0.79% | 81.44% | 0.00% | 45.92% |
| baseline | 11132 | 44.86% | 1.06533 | 0.64414 | 0.58% | 100.00% | 0.00% | 0.00% |
| bayes | 11132 | 47.23% | 1.04252 | 0.62731 | 1.86% | 88.03% | 0.00% | 24.77% |
| catboost | 11132 | 50.90% | 0.99764 | 0.59730 | 1.28% | 81.46% | 0.00% | 45.92% |
| draw | 11132 | 50.94% | 0.99579 | 0.59674 | 1.03% | 81.26% | 0.00% | 46.35% |
| elo | 11132 | 50.54% | 1.01354 | 0.60657 | 2.37% | 81.80% | 0.00% | 44.28% |
| isotonic | 11132 | 50.75% | 1.02787 | 0.59922 | 1.48% | 82.56% | 0.94% | 43.13% |
| lightgbm | 11132 | 50.94% | 0.99551 | 0.59658 | 0.70% | 80.84% | 0.41% | 46.64% |
| multiclass | 11132 | 50.76% | 0.99881 | 0.59796 | 0.98% | 82.14% | 0.00% | 44.51% |
| platt | 11132 | 50.71% | 0.99650 | 0.59699 | 1.03% | 82.16% | 0.00% | 44.31% |
| raw | 11132 | 50.89% | 0.99576 | 0.59651 | 0.79% | 81.44% | 0.00% | 45.92% |

All four folds retained raw pooling. Platt, isotonic and multiclass calibration failed to improve selection loss sufficiently. The ensemble assigned an average 24.08% probability to draws against an observed 23.88%, yet ranked a draw first zero times. This is a major limitation for picking outcomes. The dedicated draw component alone had draw Brier 0.17844, versus 0.17829 for the final distribution. No draw threshold was tuned on the test results.

## Matched archived components

| Model or group | N | Accuracy | Log loss | Brier | ECE | Home recall | Draw recall | Away recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V4-tree-bayes | 11132 | 47.07% | 1.04262 | 0.62739 | 1.88% | 87.93% | 0.00% | 24.40% |
| V4-tree-catboost | 11132 | 51.17% | 0.99985 | 0.59773 | 0.98% | 81.96% | 0.00% | 46.06% |
| V4-tree-lightgbm | 11132 | 51.10% | 0.99862 | 0.59708 | 0.86% | 80.66% | 0.38% | 47.44% |
| V5 | 11132 | 50.89% | 0.99576 | 0.59651 | 0.79% | 81.44% | 0.00% | 45.92% |

For V5 minus the archived LightGBM component the loss difference was −0.00286 with a 95% interval of [−0.00501, −0.00071]. Against archived CatBoost the difference was −0.00409 [−0.00619, −0.00205]. Against V5’s own LightGBM it was +0.00025 [−0.00074, +0.00124]. These are not comparisons to the full V4 ensemble.

## Price reference and unavailable comparisons

| Model or group | N | Accuracy | Log loss | Brier | ECE | Home recall | Draw recall | Away recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| V5 | 6074 | 50.74% | 0.99957 | 0.59686 | 1.64% | 81.38% | 0.00% | 48.86% |
| untimedBook | 6074 | 52.50% | 0.98211 | 0.58524 | 1.78% | 82.54% | 0.19% | 52.82% |

Only the 6,074 matches with all three decimal prices above one were included here. Prices came from a single archived ESPN feed without reliable observation timestamps. The numbers are a descriptive reference after removing the margin. They never entered replay training or prediction. They cannot establish a tradable edge.

There were zero verifiable historical paired rows for complete V3, V4, consensus or Pinnacle at issuance. The V3 exploratory file uses a ratings proxy and lacks stable IDs. The V4 replay contains three components only. The live market overlay, contextual corrections, confirmed-lineup changes, CLV and simulated returns have no verified forward results yet. There are no valid historical execution prices for the value rules. All unavailable comparisons remain unreported. Publication receipts and future settlements are required.

## Feature ablations

Positive change below means removing the group worsened log loss. Each comparison has the same 11,132 matches.

| Group removed | Loss change | 95% interval |
|---|---:|---:|
| form | +0.00018 | [-0.00052, +0.00086] |
| league | +0.00472 | [+0.00280, +0.00683] |
| players | -0.00030 | [-0.00103, +0.00041] |
| shots | +0.00118 | [+0.00031, +0.00206] |
| table | +0.00076 | [-0.00001, +0.00160] |

League features together with the local adjustment and shot features have the clearest support. Form, table and player group intervals cross zero. The Bayesian component received roughly 1.6–2.2% weight across the four folds. Removing the player group does not test a confirmed-lineup effect, since replay uses projected XIs.

## Reliability bands

| Model or group | N | Accuracy | Log loss | Brier | ECE | Home recall | Draw recall | Away recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| high | 4539 | 51.69% | 0.99530 | 0.59398 | 1.90% | 93.66% | 0.00% | 20.00% |
| low | 390 | 44.87% | 0.99513 | 0.61002 | 2.43% | 29.80% | 0.00% | 78.79% |
| medium | 6203 | 50.69% | 0.99614 | 0.59752 | 1.46% | 73.80% | 0.00% | 57.53% |

## Calibration curve

| Mean predicted | Observed | Games |
|---:|---:|---:|
| 37.97% | 38.14% | 2066 |
| 44.66% | 44.82% | 4206 |
| 54.59% | 54.62% | 2834 |
| 64.19% | 66.45% | 1386 |
| 74.05% | 81.09% | 603 |
| 82.74% | 91.89% | 37 |

## Monthly performance

| Model or group | N | Accuracy | Log loss | Brier | ECE | Home recall | Draw recall | Away recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-01 | 1094 | 51.55% | 0.98585 | 0.59086 | 1.48% | 84.39% | 0.00% | 45.94% |
| 2026-02 | 1251 | 51.24% | 0.98585 | 0.58918 | 2.28% | 81.93% | 0.00% | 46.65% |
| 2026-03 | 1186 | 50.25% | 1.02137 | 0.61245 | 2.80% | 80.95% | 0.00% | 45.97% |
| 2026-04 | 1387 | 51.12% | 1.00541 | 0.60149 | 1.80% | 83.92% | 0.00% | 47.10% |
| 2026-05 | 974 | 48.05% | 1.03214 | 0.61954 | 3.14% | 78.60% | 0.00% | 42.48% |
| 2026-06 | 25 | 40.00% | 1.10623 | 0.67559 | 16.29% | 100.00% | 0.00% | 30.00% |
| 2026-07 | 232 | 60.34% | 0.88722 | 0.53627 | 6.94% | 84.48% | 0.00% | 56.76% |
| 2026-08 | 1063 | 49.39% | 0.99417 | 0.59787 | 5.01% | 81.74% | 0.00% | 41.97% |
| 2026-09 | 1130 | 47.96% | 1.01681 | 0.61039 | 2.66% | 80.12% | 0.00% | 42.24% |
| 2026-10 | 1384 | 52.82% | 0.97625 | 0.58281 | 3.67% | 82.34% | 0.00% | 47.00% |
| 2026-11 | 1179 | 52.84% | 0.97506 | 0.58107 | 2.89% | 77.74% | 0.00% | 50.51% |
| 2026-12 | 227 | 51.10% | 0.97714 | 0.59299 | 6.19% | 78.90% | 0.00% | 46.88% |

## All competitions

Small samples are descriptive only. The [machine-readable results](v5-results.json) include coverage counts, all calibration bins, paired intervals, fold details and the dataset fingerprint.

| Model or group | N | Accuracy | Log loss | Brier | ECE | Home recall | Draw recall | Away recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| arg.1 | 487 | 45.79% | 1.04081 | 0.62622 | 4.96% | 89.81% | 0.00% | 27.54% |
| aus.1 | 134 | 35.82% | 1.13874 | 0.69328 | 12.24% | 74.00% | 0.00% | 27.50% |
| aut.1 | 180 | 48.89% | 1.01717 | 0.60969 | 3.02% | 79.76% | 0.00% | 41.18% |
| bel.1 | 259 | 52.90% | 0.97444 | 0.58080 | 1.97% | 74.56% | 0.00% | 57.78% |
| bra.1 | 370 | 51.62% | 1.00637 | 0.60268 | 3.19% | 81.32% | 0.00% | 45.74% |
| chi.1 | 227 | 47.14% | 1.02957 | 0.61941 | 2.12% | 74.07% | 0.00% | 39.13% |
| den.1 | 176 | 51.70% | 1.03294 | 0.62245 | 8.63% | 80.82% | 0.00% | 60.38% |
| eng.1 | 331 | 45.62% | 1.06262 | 0.64222 | 6.82% | 83.58% | 0.00% | 41.05% |
| eng.2 | 497 | 43.66% | 1.05131 | 0.63370 | 5.87% | 81.64% | 0.00% | 30.00% |
| eng.3 | 494 | 46.96% | 1.04098 | 0.62559 | 2.77% | 85.17% | 0.00% | 38.03% |
| eng.4 | 493 | 47.87% | 1.04460 | 0.62951 | 2.39% | 81.17% | 0.00% | 38.73% |
| eng.5 | 495 | 53.13% | 1.01057 | 0.60394 | 6.41% | 84.51% | 0.00% | 43.11% |
| eng.fa | 79 | 62.03% | 0.65029 | 0.41866 | 9.53% | 72.73% | — | 48.57% |
| eng.league_cup | 73 | 63.01% | 0.68046 | 0.44190 | 5.52% | 83.33% | — | 43.24% |
| esp.1 | 355 | 50.70% | 0.98737 | 0.58544 | 5.39% | 77.11% | 0.00% | 50.49% |
| esp.2 | 427 | 51.99% | 1.00566 | 0.60129 | 5.33% | 87.62% | 0.00% | 35.71% |
| esp.copa_del_rey | 23 | 56.52% | 0.71718 | 0.47199 | 4.65% | 50.00% | — | 60.00% |
| fra.1 | 275 | 49.45% | 1.00728 | 0.60301 | 4.54% | 74.36% | 0.00% | 54.44% |
| fra.2 | 272 | 43.38% | 1.05993 | 0.64147 | 5.69% | 85.45% | 0.00% | 28.92% |
| fra.coupe_de_france | 17 | 70.59% | 0.63777 | 0.39844 | 23.26% | 100.00% | — | 28.57% |
| ger.1 | 277 | 54.87% | 0.97047 | 0.57591 | 7.67% | 78.57% | 0.00% | 64.63% |
| ger.2 | 275 | 45.09% | 1.04062 | 0.62532 | 3.67% | 79.84% | 0.00% | 29.58% |
| ger.dfb_pokal | 32 | 71.88% | 0.54866 | 0.33730 | 8.18% | 73.33% | — | 70.59% |
| gre.1 | 205 | 54.15% | 0.95395 | 0.56417 | 6.64% | 86.52% | 0.00% | 57.63% |
| ita.1 | 348 | 55.46% | 0.95954 | 0.56725 | 3.17% | 80.95% | 0.00% | 59.20% |
| ita.2 | 348 | 47.70% | 1.03177 | 0.62005 | 8.57% | 87.01% | 0.00% | 34.78% |
| ita.coppa_italia | 28 | 67.86% | 0.79094 | 0.45918 | 7.55% | 94.44% | 0.00% | 25.00% |
| jpn.1 | 306 | 51.63% | 1.01155 | 0.60385 | 3.06% | 78.17% | 0.00% | 41.59% |
| ksa.1 | 325 | 59.69% | 0.89364 | 0.52274 | 4.21% | 81.21% | 0.00% | 72.28% |
| ksa.kings.cup | 7 | 85.71% | 0.42701 | 0.23439 | 15.63% | 0.00% | — | 100.00% |
| ned.1 | 287 | 49.48% | 1.02287 | 0.61294 | 3.19% | 77.06% | 0.00% | 59.18% |
| ned.2 | 340 | 47.65% | 1.04929 | 0.63297 | 6.29% | 75.80% | 0.00% | 38.39% |
| ned.cup | 33 | 63.64% | 0.66272 | 0.43177 | 13.25% | 72.22% | — | 53.33% |
| nor.1 | 222 | 53.15% | 0.96037 | 0.56835 | 2.99% | 76.15% | 0.00% | 50.72% |
| por.1 | 270 | 56.30% | 0.92935 | 0.54811 | 6.24% | 85.47% | 0.00% | 59.77% |
| por.taca.portugal | 14 | 78.57% | 0.78717 | 0.46789 | 21.81% | 88.89% | 0.00% | 75.00% |
| rsa.1 | 205 | 47.32% | 0.98764 | 0.59133 | 5.21% | 92.00% | 0.00% | 47.46% |
| sco.1 | 212 | 54.72% | 0.95844 | 0.56559 | 7.91% | 81.63% | 0.00% | 50.00% |
| sco.2 | 164 | 51.83% | 1.01913 | 0.60938 | 6.62% | 85.14% | 0.00% | 46.81% |
| sco.cis | 80 | 77.50% | 0.61358 | 0.38717 | 15.03% | 86.67% | — | 65.71% |
| sco.tennents | 44 | 63.64% | 0.64459 | 0.41805 | 6.26% | 64.29% | — | 62.50% |
| swe.1 | 235 | 46.81% | 1.03812 | 0.62282 | 3.51% | 72.73% | 0.00% | 47.50% |
| tur.1 | 260 | 55.00% | 0.96394 | 0.57337 | 4.28% | 77.05% | 0.00% | 62.03% |
| uefa.champions | 163 | 62.58% | 0.89985 | 0.52204 | 7.28% | 83.53% | 0.00% | 56.36% |
| uefa.europa | 151 | 56.29% | 0.97148 | 0.57663 | 6.62% | 82.61% | 0.00% | 50.91% |
| uefa.europa.conf | 82 | 56.10% | 0.95451 | 0.56483 | 4.34% | 87.18% | 0.00% | 41.38% |
| uefa.nations | 25 | 60.00% | 0.93078 | 0.54062 | 19.04% | 92.31% | 0.00% | 50.00% |
| usa.1 | 530 | 49.81% | 1.04041 | 0.62499 | 3.59% | 82.33% | 0.00% | 39.07% |
