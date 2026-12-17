# V5 publication contract and ScoreVane handoff

The optional kind is `data:v5`. It uses the existing `site_sections` table and database run key. The kind already satisfies migration 0025. No DDL, permission change, replacement source, new route or HTML extraction is needed.

## Discovery

The existing meta fields remain unchanged. An available V5 publication adds only this property.

```json
{"forecastsV5":{"kind":"data:v5","version":1,"status":"experimental"}}
```

Request this part with the exact text `meta.run` returned by the reader. Do not round the PostgreSQL timestamp through JavaScript Date. The payload's `builtAt` must match `meta.builtAt`, the logical dashboard snapshot timestamp. The database run timestamp can differ. Tabs, style, scripts, V4, optional outlook, optional V5 and finally meta share one transaction. A V5 savepoint failure drops the optional section and pointer. Every body remains gzip-compressed. Existing cache keys, notification flow, two-day retention, routes and public markup remain unchanged.

## JSON version 1

See the [complete synthetic example](v5-site.example.json) and the validated allowlist in `src/dashboard/v5.ts`. Values shown in the example are test fixtures.

- The envelope has `version: 1`, `model: "V5"`, `status: "experimental"`, `sources.V5: "experimental"`, `outcomes: ["home","draw","away"]`, ISO timestamps `generatedAt` and `builtAt`, `games`, `performance`, `calibration`, `coverage`, `training` and `correlatedLeagues`. The game list may be empty.
- A game uses `id` for the existing ESPN string ID, identical to the board game ID. `fixtureKey` is the Sports Intel natural key. `league` is the engine code, such as `en.1`. `competition` is the ESPN code, such as `eng.1`. `teams` is the ordered pair of ESPN team IDs. Verify exact kickoff, competition and known team IDs. Names are for display. Only `sport: "soccer"` is covered. Keep American `football` separate.
- `source` is exactly `V5`, with `status: "experimental"`. Use only `probabilities.V5` for the V5 forecast. All triples are finite fractions in home, draw, away order with a unit sum within 0.000001. Multiply by 100 only for display. `components` includes core, lightgbm, catboost, draw, bayes, elo, Market and V3. V4, Dixon-Coles and Pinnacle are optional components. A component is never a substitute forecast.
- `confidence`, `agreement`, `dataCompleteness` and `uncertainty` are fractional diagnostics. The last is the maximum standard deviation across expert probabilities. `reliability` is low, medium or high. `abstain` and `confirmed` are booleans. Warnings and factors are arrays of plain text. Escape all display text.
- The `market` object carries first observed and current margin-free triples, `observedAt`, book count, signed movement in fraction units, and a nullable margin-free `pinnacle` triple. `history` is oldest first. Each distinct update has `issuedAt`, `confirmed`, `probabilities` as a triple, `market` as a triple and `reasons`. The first point is the initial forecast. An unchanged reissue need not append another point.
- `performance.forward.models` covers acknowledged and settled forecasts. `performance.replay.models` is historical price-free research. Either map can be empty or absent. Model metrics carry sample count, top-choice accuracy, log loss, Brier, ECE, class recall, calibration bins, optional draw diagnostics and paired loss intervals. A class without observations has null recall. Compare only identical coverage. `training` carries version, SHA-256 fingerprint, seed and through timestamp. `calibration` carries selected method and validation losses. Coverage fields are counts, with contextFit encoded as zero or one. Correlated league pairs use engine codes.
- No private player records, named injury details, price offers, exchange odds, account data, weights or raw ledgers are included. Model Value remains private. The existing `data:v4` part and `meta.forecasts` are untouched.

## Verification

From Sports Intel run `pnpm exec tsx scripts/check-v5-reader.ts ../scorevane`. It transpiles the sibling reader files in memory and substitutes fixture SQL, cache and telemetry adapters. No connection string is loaded. The unchanged reader at local revision `36cda78` read all eleven tabs, discovered the old V4 source, extracted prediction rows and served the same stable game from both separate builder data and the V5 section. The legacy builder still received its `bs-data` placeholder and original script initialization. This verifies code compatibility on isolated data. No site was deployed or production database queried.

## Ready-to-copy ScoreVane implementation prompt

> Work only in ScoreVane. Read Sports Intel's docs/model-v5-scorevane-integration.md and docs/v5-site.example.json. Add an optional IntelMeta.forecastsV5 pointer and a readV5(meta) function parallel to readV4. Accept only kind data:v5, version 1 and experimental status. Fetch through readIntelPart with the exact meta.run. Validate the envelope, builtAt equality, timestamps, unique IDs and finite normalized home/draw/away triples. Match ESPN id, kickoff, competition and known team IDs. Hide missing, malformed, future, expired or mismatched data. Use only probabilities.V5 as V5. Never fill gaps from V4 or production. Add a distinct experimental V5 source to soccer comparisons, a gated explanation and history view, and performance views that separate replay from published settlements. Label confidence separately from outcome probability. Honor abstention. Keep any slip comparison opt-in and withhold joint estimates for missing legs, repeated teams, same leagues and correlated league pairs. Preserve all current tabs, defaults, V4, outlook, source labels, soccer and football keys, bs-data, separate board fetching, member restrictions, account actions, caching and routing. Do not expose private offers or exchanges. Test old-only, valid, empty, stale, malformed and duplicate fixtures locally. Do not change Sports Intel or LeagueCred, run production migrations, push or deploy.
