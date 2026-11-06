# M3 prediction-model readiness

Assessed on 2026-11-06. Figures come from `docs/COVERAGE.md`.

**Verdict: ready for team-level baselines evaluated by historical replay. Not ready for player-level, news-driven, or market-relative models, and not ready to claim anything about live performance.**

## Scorecard

| Input | State | Ready? |
| --- | --- | --- |
| Historical results | 51,135 usable, 19 competitions, 2010 to 2026 | **Yes** |
| Result accuracy | Bundesliga 4,931 of 4,931 agree with OpenLigaDB. 2026 overlap 380 of 380 agree. Elsewhere, format checks only | **Mostly** |
| Point-in-time rules | Two modes, enforced by the database, tested | **Yes** |
| Rights boundary | Training reads go through rights-filtered functions | **Yes**, research and ML only |
| Team identity | 536 names resolved, audit clean | **Yes** for 2026 links. Models can also use source names |
| Live collection | Works when run, not scheduled | **No** |
| Forward fixtures | Depends on openfootball, last updated 2026-09-22 | **No** |
| News features | About 5 days, 62 clubs, 47% recall on a small blind sample | **No** |
| Availability | Claims only, no structured source | **No** |
| Player minutes and lineups | None | **No** |
| Market odds | None | **No** |

## What M3 can honestly do

1. Fit always-home, base rates, Elo, and a Poisson goals model on results.
2. Use date-based walk-forward windows from `src/evaluation/splits.ts`.
3. Fix metrics first: log loss, Brier score, calibration.
4. Report the holdout once, with sample sizes and intervals.

The result is a statement about historical predictive skill against simple baselines. It says nothing about betting value.

## What M3 cannot claim

| Claim | Why not |
| --- | --- |
| Beating the market | No odds, so no benchmark |
| Profitability | Needs market prices and realistic costs |
| Live performance | Needs forward predictions recorded before kickoff, over a long enough period |
| News improves predictions | News history is days long. It needs months of forward collection |
| Injuries affect results by a given amount | No structured data, and claims carry no impact on purpose |
| Accuracy across all leagues equally | Coverage and verification differ by league |

## Risks to plan around

1. **Uneven final holdout.** Training has 46,777 results. The holdout from 2025-07-01 has 4,358, across only 15 of 19 competitions. Nine leagues have 340 to 650 each. Belgium, Turkey, Austria, Scotland, Greece, and Copa Libertadores have 29 to 104, and MLS, Argentina, Mexico, and the Champions League have none. Report holdout results by league, and do not pool away the gaps.
2. **Corrections leak slightly in replay.** See `docs/POINT_IN_TIME.md`.
3. **Date-only history.** 4% of matches have no kickoff time, and none has a UTC kickoff outside OpenLigaDB's cross-check data. Rest-day features must work in whole days.
4. **Promotion breaks identity.** Names are per-source, and 243 are unresolved in LeagueCred. Build rating history from source names plus reviewed links.
5. **Unknown fixtures in predictions.** Tighten this check first. See `docs/POINT_IN_TIME.md`.
6. **Awarded matches.** They are excluded as results, but standings features must handle them.

## Recommended order

1. Deploy now. Every day without collection is forward evidence that cannot be recovered.
2. Tighten the unknown-fixture rule.
3. Solve forward fixtures. Parse Football.TXT from the country repositories, which are CC0 and were newer when checked. Otherwise forward predictions lack a schedule.
4. Build the baselines and report historical replay.
5. Start `forward_shadow` predictions. They cost nothing and start the only clock that matters.
6. After several months of news, test whether claims add anything, against the blind-measured quality.

## Decisions needed from you

| Decision | Why it blocks | Recommendation |
| --- | --- | --- |
| Deploy | No scheduled collection until authorized | Follow `docs/DEPLOYMENT.md` |
| Odds | No market benchmark otherwise | Ask Football-Data.co.uk's owner first, since it is free |
| Commercial intent | Nothing is exportable commercially | Get legal advice before investing in commercial features |
| LLM budget | Recall is limited by rules | Wait until a model shows news is worth improving |
