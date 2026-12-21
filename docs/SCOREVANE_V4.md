# Sports Intel → ScoreVane publishing contract

Sports Intel produces all six surfaces. ScoreVane owns its route, navigation, access controls and match page. The consumer can deploy independently. Existing snapshots do not have the new parts.

## Read one complete run

Use the existing read-only `site_sections` connection. Read the newest `meta` and retain its database `built_at::text` with microseconds. Read every other part by that exact database timestamp and kind, gunzip `body_gz`, then decode UTF-8. The timestamp inside the JSON is a display timestamp. It is not the database join key.

| Kind | Meaning |
| --- | --- |
| `meta` | Existing keys remain. `tabs` includes `performance`. `forecasts` is `{"kind":"data:v4","version":1}`. |
| `tab:performance` | Model Performance HTML fragment. No slip dependency, no standalone document or inline execution required. |
| `data:v4` | Version 1 JSON. Read on the server, keeping gated player data behind the site's existing entitlements. |
| `tab:predictions`, `tab:picks`, `tab:analyst`, `tab:build` | Existing full tab fragments with additive V4 elements when covered. |
| `style`, `script:main`, `script:builder` | Use the existing scoped style and script loaders. The builder still supports inline `bs-data` and the split board via `data-src`. |

Rows are still compressed and inserted in one transaction, with meta last. New runs contain 11 tabs and five other parts. Discover parts from meta instead of depending on the count. No table migration or extra database grants are needed.

## Version 1 JSON

The [JSON Schema](v4-site.schema.json) describes the standalone `data:v4` body. The [synthetic example](v4-site.example.json) shows one game. All timestamps are ISO 8601 with an offset. Probabilities are fractions. Use the exact case of source identifiers. The `sources` map classifies each source.

| Classification | Identifiers |
| --- | --- |
| Main soccer forecast | `V6` when available |
| Comparison | `V5` (price-free core), `V4` (earlier ensemble) |
| Other production sources | `LightGBM` (existing Model), `Analyst`, `Dixon-Coles` |
| Benchmark | `Market` |
| Experimental | `V4-LightGBM` (new tree), `CatBoost`, `Bayesian`, `V3`, `V3.1` |

- `version` is 1. `builtAt` matches meta.builtAt. `generatedAt` is the V4 export time, or null without an export. `outcomes` is always `["home","draw","away"]`.
- `games[]` joins on ESPN string `id` and the instant of `kickoff`. Keep `fixtureKey` opaque. `league` uses the original model's competition codes, such as `en.1` for `eng.1`. `teams` contains ESPN home and away IDs in that order. Never match on display names alone.
- Covered games include `probabilities.V6`, `probabilities.V5` and their `versionIssuedAt`. The V4 envelope retains its legacy status for compatibility. Use the version keys for display and scoring. V5 here is the price-free core. The separate optional V5 overlay has its own payload.
- Each game has `source: "V4"`, `status: "experimental"`, `issuedAt`, `confirmed`, `heldBack` and `probabilities` by source. Dixon-Coles is optional. `confidence` is the largest V4 probability. `agreement.matching` counts other model forecasts with the same top outcome, out of `agreement.total`. The ensemble itself and Market are excluded. Ties use the first outcome. Agreement is not a win probability.
- `history[]` is ordered by issue time. Each point has `issuedAt`, `probabilities` for V4, `confirmed` and `checkpoints[]`. The labels are `first`, `24h`, `6h`, `60m`, `15m`, `lineups` and `latest`. One observation can cover several labels. Missing windows are never backfilled.
- `lineupChanges.home` and `.away` contain `in` and `dropped` name arrays compared to the expected XI. Null means unknown. An empty array means no changes reported. `playerImpact` has the same two sides with arrays of `{name, impact, missing}`. Impact is estimated goals per game relative to average. Missing means absent from the expected or confirmed starters. It does not assert an injury.
- `signals` has each side's days of rest (capped at 14), games in 14 days (`load14`), average reported minutes per starter (`minutes14`), changes since the previous XI (`rotation`), share of recent formations different from the last (`tactics`), change in starter rating (`replacement`) and shared starts (`chemistry`). Signals, lineup changes and player impact may be null for older records. Treat null as unavailable.
- `performance` is keyed by `All leagues` and display league names. Each group has `start`, `end`, `models` by source, `timings` by checkpoint, `markets` for V3.1 goals, and `errors` by V4 selection and lineup group. Each metric contains game count `n`, accuracy `acc`, mean log loss `loss`, Brier score `brier`, `streak` (W or L plus length), and `bins` of [mean confidence, observed accuracy] or null. Confidence bands are below 40%, 40–50%, 50–60%, 60–70% and at least 70%. Paired timing rows use games with all four timed windows. These are forward results on games with V4 coverage. Coverage may differ by source.
- `correlatedLeagues` is an array of two-code pairs. Pairs are symmetric. Read the [V4 method](MODEL_V4.md) for the sampling and correlation thresholds.

## Markup and consumer handoff

1. **Predictions** preserves the row, team spans, result and legacy Model tooltip. Covered games have a `data-version-id` block with separate `span.triple` tooltips for V6, V5 and V4. Match the ESPN game ID, league and kickoff. Lead with V6 and score each source independently.
2. **Picks** adds confidence and agreement in the existing status cell, separate from eligibility. The existing `.pick-ready`, `.fav-add`, `data-key`, held reasons and game identifiers are unchanged.
3. **Analyst** adds experimental player and team signals within the existing `.an-body` after the production forecasts. The existing `details.an-game[data-id]`, summary, `.an-3`, and lazy body boundary are preserved. Do not expose full Analyst bodies through a free JSON endpoint.
4. **Build a slip** optionally adds `board.games[].v4` containing `version`, `source`, `status`, `p`, `teams`, `league`, `heldBack`, `issuedAt` and `correlated` (other league codes). Keep this object when splitting the board. The published builder renders the comparison in `#bs-note` and the evaluation report. It uses 1X2 outcomes or home/away plus draw for double chance. It shows a product only for complete coverage with no correlation warning. Shared fixtures, teams, leagues and same-UTC-day correlated league pairs suppress the V4 joint estimate. Existing calibrated chances, payouts, saves and leg keys are unchanged.
5. **Model Performance** uses tab ID `performance` and title `Model Performance`. Add the reader route only when supported by the run. It is not a member of `slipTabs`.
6. **Match details** can use the game history and lineup changes in JSON. Sports Intel also includes a `.v4-history` disclosure in Predictions, inline history in Analyst and a Forecast history tab for covered private Matchday games. There is no separate public Matchday tab.

## Failure handling and rollout

If meta lacks the descriptor, the version is unsupported, a section has expired, or a game has no matching forecast, keep the existing production data and omit the extra controls. A new run with no V4 export still has an empty JSON envelope and a waiting state in Model Performance. The publisher rejects mismatched fixtures, future timestamps, stale pre-match data over six hours old, invalid probabilities and ambiguous duplicate IDs. It never substitutes a production forecast for V4.

The daily and midday jobs prepare inputs, run the experimental models, then publish once and revalidate ScoreVane. A failed experimental step does not block production publication. The same V4 export feeds both private and public rendering. The contract tests live in `tests/unit/v4-site.test.ts`, `tests/unit/builder.test.ts`, `tests/integration/m5.test.ts` and `research/tests/test_model_v4.py`.
