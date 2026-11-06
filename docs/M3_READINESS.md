# M3 outcome and next steps

*M3 record. Some blockers below have since been resolved: results are current again, and forward forecasts have started. See `docs/FORWARD_VALIDATION.md`.*

Assessed on 2026-11-06. Full numbers are in `docs/MODEL_RESULTS.md`, which is generated from recorded results.

**Recommendation: do not advance to paper betting. Advance to probability-only forward tracking once a fresh results feed exists.**

Paper betting needs market prices, and there are none. A paper bet with no price cannot be scored.

## What the models showed

On 4,329 holdout matches the system cannot have seen during selection:

- **Home / draw / away:** LightGBM log loss 1.0014, base rate 1.0759. That is a real gain over naive rates. Its edge over Dixon-Coles is small but clear (-0.0031, interval -0.0053 to -0.0008). Its edge over plain Elo is not established (-0.0042, interval -0.0084 to +0.0002).
- **Over 2.5:** LightGBM 0.6822, base rate 0.6873. A real but very small gain.
- **Both teams to score:** LightGBM 0.6852, base rate 0.6881. A real but very small gain.

## Failed experiments

| Experiment | Result |
| --- | --- |
| Ensemble of Dixon-Coles and LightGBM | Failed its pre-set bar in all three markets, so it is not used |
| Poisson and Dixon-Coles on over 2.5 | No better than the base rate on the holdout |
| Poisson and Dixon-Coles on both teams to score | No better than the base rate on validation or holdout |
| Goal-model calibration on those markets | Too extreme: slope about 0.6 on the holdout |
| Dixon-Coles over Poisson | No overall gain on the holdout. It cannot affect over 2.5 at all, by construction |
| LightGBM everywhere | Not best everywhere. Elo was better in the Championship and Brazil |
| News recall work | Rules-3 scored 67% recall on its tuning set and 44% blind. The true gain over rules-2 was 2 headlines of 48 |
| M2's news precision | The reported 14 of 14 was lucky. On a larger blind set it is about 83% |
| Country repositories for freshness | Newer commits, same last results (2026-09-20) |
| GDELT DOC API | Answered 429, even at 7-second spacing |

Goal models were tuned on home / draw / away only, which may explain part of their weakness on goal markets. That was not tested, since the holdout is now spent for this config.

## Limits on these results

1. **The holdout is thin in places.** Scotland, Austria, and Greece have 62 to 71 matches. MLS, Argentina, Mexico, and the Champions League have none.
2. **No market benchmark.** Beating a base rate says nothing about beating bookmakers. Do not infer betting value.
3. **Historical replay, not live.** These are backtests. Corrections to results can leak slightly. See `docs/POINT_IN_TIME.md`.
4. **Results are checked independently only for the Bundesliga.**
5. **The holdout has now been used.** Any change to a model needs new data to evaluate it. Forward data is the only clean source left.
6. **Only finished matches are in the data**, so abandoned or cancelled fixtures are not scored.

## Blockers

| Blocker | Why it matters | Action |
| --- | --- | --- |
| No Neon project | Artifact state is lost after 7 days without a success | Your login, see `docs/DEPLOYMENT.md` |
| No fresh results outside the Bundesliga | Forward predictions would rest on ratings 7 weeks old | Find a permitted feed. OpenLigaDB covers Germany only. Its terms page still needs reading before ML use |
| No odds | No market benchmark and no paper betting | Written permission from Football-Data.co.uk, or a paid budget you approve |
| Commercial rights | Nothing can be used commercially | Legal view, Football DataCo especially |
| GitHub billing not readable | Cannot confirm usage against your plan | Check Settings, Billing |

## Suggested M4

1. Set up Neon.
2. Find a permitted fresh results source. Everything forward depends on it.
3. Then start `forward_shadow` predictions with the frozen LightGBM. They cost nothing and are the only honest test left.
4. Fix calibration of the goal markets, evaluated on forward data only.
5. Test whether availability claims add anything, once months of news exist.

Move to paper betting only after a permitted odds source exists and forward probabilities have held up for a meaningful sample.
