# Market benchmark and `market-info-v1`

Does the model know anything the market does not? This work places no bets and makes no claim about profit.

## Benchmark

`pnpm intel benchmark:report` runs daily in the workflow summary. It is separate from the paper study report.

| Rule | Value |
| --- | --- |
| Market | Newest complete snapshot before kickoff, so books from different moments never mix |
| Eligible quote | Back price, observed before kickoff and stamped by the book before kickoff |
| Consensus | Mean of proportionally de-vigged books, at least 3 complete books |
| Forecast | Issued before kickoff |
| Compared | Market, LightGBM, Elo, and Dixon-Coles as stored in each forecast's features |
| Same matches | Every forecaster is scored on the same set |
| Intervals | Whole weeks resampled, since a round's matches are not independent |

The market is often seen after the forecast, which favours it. That is deliberate: it is the harder test. A second comparison uses the market as it stood at forecast time, once later cohorts make that possible. The first 45 forecasts came before any price was collected.

## `market-info-v1`

Rules are in `src/benchmark/protocol.ts`, and registered with a hash by the workflow before any eligible match exists.

**No historical prices are available.** Football-Data.co.uk stays quarantined and paid history is out of scope. So fit and validation data can only come from matches still to be played. The holdout and the first 45 forecasts are excluded by rule, and tests hold that.

| Stage | Matches | Use |
| --- | ---: | --- |
| Fit | 300 | Two weights, `softmax(a log market + b log model)`, pulled toward market alone |
| Validation | 100 | Picks the penalty from 1, 10 or 100 |
| Freeze | | Weights recorded once, append-only. Test matches must kick off after this |
| Test | 800 | Scored once, when complete |

Improvement is claimed only if the whole 95% interval on combined minus market log loss is below zero. Anything else is reported as no established improvement.

**Timing.** About 1,230 matches remain in the five leagues this season, and 1,200 are needed, with a gap for settling before the freeze. Expect the test set to finish around the end of the season or early in 2027-28. Fit could be ready around January 2027.

**Power is unknown.** Log loss gaps against a good market are small and paired variance cannot be measured until matches settle. An interval reaching zero after 800 matches may mean no effect, or an effect too small to see. It will be reported as exactly that.

**The steps refuse to run early.** `research/market_info.py fit` waits for 400 settled matches, cannot refit after a freeze, and `score` waits for all 800.

## Settlement

A settlement cannot be undone, so a result needs Wikipedia and a second source to agree. The database refuses a row without one.

| League | Second source |
| --- | --- |
| en.1, es.1, de.1 | OpenLigaDB, then The Odds API scores after 48 hours |
| it.1, fr.1 | The Odds API scores, which is the only one |

A disagreement holds the match for a person. The scores endpoint is a separate registry entry from the prices, with a `cross_check` role, so it cannot train a model. The price entry keeps its role of `none`.

## Kickoffs

From the next cohort, a linked match takes its date from the provider's kickoff before features are computed. Each forecast records where its date came from. The first 180 are unchanged.

## News

News collection continues and never touches a frozen forecast. The benchmark splits matches by whether an availability claim was known before the market snapshot. This is exploratory: extraction recall was 44% on blind data, so a null result may reflect the extractor.

## Limits

- One snapshot a day means no true closing prices.
- A match on the day of a forecast run cannot be forecast, and Friday games in the first cohort were lost that way.
- Athletic and Rayo were each a game short of their matchday, which is untraced.

## Costs

All free. Projections assume the current rates.

| Resource | Now | Monthly rate | Limit |
| --- | ---: | ---: | ---: |
| Odds credits | 42 used | About 310 prices, at most 80 scores | 500 ceiling, paced daily |
| Neon storage | 108 MB | About 75 MB from odds, after limiting rows to matches within 7 days | Stops at 800 MB, of 1 GB |
| Neon transfer | 571 MB this month | About 950 MB: weekly dumps plus daily exports | Stops at 4 GB, of 5 GB |
