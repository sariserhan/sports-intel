# Model V3 football evaluation

V3 estimates home win, draw and away win probabilities alongside existing forecasts. It never feeds Picks, slips, the paper study or market-info-v1. Promotion requires a separate decision.

## Inputs and timing

During dashboard publication, src/dashboard/v3-input.ts joins the existing LightGBM forecast and consensus from at least three bookmakers to a single Analyst match with the same league, kickoff and matching teams in order. It skips missing or ambiguous matches, future observations, Analyst builds older than six hours and prices older than 36 hours.

The initial log probability weights are 80% market, 8% Model and 12% Analyst. A regularized multinomial regression learns adjustments for each source, market movement since first observation, confirmed lineup changes, missing key players, confirmed availability reports, expected goal differential and league home and draw effects. Missing optional signals contribute no adjustment. Confidence is the highest predicted probability. Disagreement is the largest range between the three sources for any outcome.

The last valid forecast issued before kickoff counts once. An early lineup cannot replace a confirmed one. A changed kickoff invalidates the previous forecast. Only matching dashboard settlements supply outcomes.

## Forward comparison

1. Refit after settlements and freeze on the first 300 available settled games in kickoff order.
2. Take the first 800 games by kickoff with forecasts issued using those frozen weights. Wait for all their results, including slow settlements.
3. Compare all four forecasts on those same games using log loss, Brier score and accuracy. Check V3 confidence against observed frequencies by probability band.
4. Require the upper ends of both 95% paired weekly bootstrap intervals for V3 minus Model and V3 minus market log loss to be below zero. With fewer than five weeks the evidence is insufficient. No result automatically changes published picks.

## V3.1 monthly challenger

V3.1 uses the same pre-kickoff snapshots. The first run of each UTC month trains on settled games from earlier months. It uses the initial blend until 300 results, omits global home and draw offsets and requires 250 results per league for local offsets. After 300 previously issued forecasts, temperature scaling adjusts confidence using their outcomes. V3 remains frozen for comparison. Both versions are scored on the same 800 games, including games the filter held back.

Over 2.5 goals and both teams to score each have their own regularized logistic model. Each needs 100 settled matches with both Model and Analyst probabilities and a full-time score. Missing forecasts are skipped. The comparison reports Brier scores for the same games per market.

The monthly error report groups forecasts by market favourite agreement, availability reports, lineup status and source disagreement. A lineup change here means confirmation moved at least one Analyst probability by five percentage points. High disagreement means a spread of at least 15 points. For shadow straight-result picks, hold back market disagreements and groups with at least 100 prior games across five or more weeks whose 95% weekly interval indicates worse log loss than the market. These exploratory filters overlap. The public slip rules remain unchanged.

## Exploratory historical replay

The local archive yielded 6,078 scored games from January 1 through December 5, 2026. The first 300 priced training games were in December 2025. Scoring started the following month.

| Forecast | Log loss ↓ | Brier ↓ | Accuracy ↑ |
| --- | ---: | ---: | ---: |
| Single bookmaker | 0.9820 | 0.5852 | 52.52% |
| Results-only Model proxy | 1.0075 | 0.6019 | 49.82% |
| Analyst | 0.9960 | 0.5946 | 51.33% |
| V3 | 0.9870 | 0.5887 | 51.73% |
| Monthly refit alone | 0.9829 | 0.5857 | 52.83% |
| V3.1 | 0.9817 | 0.5851 | 52.50% |

The monthly refit alone had the highest hit rate. V3.1 had the lowest log loss. Its paired 95% interval against V3 was −0.0079 to −0.0028, and against the bookmaker it was −0.0015 to +0.0009. This archive informed the design, so the results are exploratory. The shadow filter retained 4,842 straight picks, with 2,560 hits. The archive has no matching goals forecasts for evaluating the two binary models.

V3 improved on the proxy and Analyst but trailed the bookmaker. The 95% interval for excess log loss versus the bookmaker was +0.0023 to +0.0077. Historical prices lack verified observation times. The replay uses one book, a monthly retrained ratings model in place of the frozen production Model and recorded starting elevens where available. It lacks the live availability and separate shot-quality adjustments. This comparison cannot establish production improvement or profitability.

## Operations

Daily and midday workflows run `pnpm --silent intel dashboard:prepare` to write research/out/v3-input.json before publication. They then run the following command with the research environment active.

```sh
python research/model_v31.py
```

The Actions summary shows progress and eventually the comparison. Both workflows share the v3-shadow-1- cache for research/out/v3-shadow.json. A cache miss starts a new evaluation and prints a notice. Check for that notice before interpreting progress. Never combine results from separate ledgers. Keep both JSON files out of Git.

To rerun the historical experiment with local Analyst, tactics and odds archives, run the following from the repository root. Use --reuse only to rescore an existing local replay file.

```sh
python research/analyst/replay_v3.py
python research/model_v31.py --replay
```
