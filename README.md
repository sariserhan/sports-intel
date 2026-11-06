# Sports Intel

A sports prediction research platform, separate from LeagueCred. It can read LeagueCred's identities through a versioned read-only contract, and shares no code or database with it.

**Status: M2 complete locally, not deployed.** It collects results, identities, and news claims with provenance. There is no model, so it makes no claim about accuracy or profitability. See `docs/M3_READINESS.md`.

## Rules enforced in code

- **Unverified means blocked.** A permission needs evidence, and database constraints reject the rest.
- **The paid-API limit is zero.** A paid source cannot be enabled, and the ledger rejects any non-zero spend.
- **Rights follow the origin.** A LeagueCred row of ESPN origin keeps ESPN's rights.
- **Evidence is append-only.** Triggers reject update, delete, and truncate.
- **Nothing is invented.** An absent value stays null, and an unmatched name stays unresolved.
- **A rumour stays a rumour.** Only a club's own site can make a claim confirmed, and no field can hold an injury's impact.
- **Data leaves through one door.** Exports read rights-filtered functions and re-check every row.
- **Time is honest.** Backtests and live predictions have separate rules. See `docs/POINT_IN_TIME.md`.

## Run it

Needs Docker, Node 22+, and pnpm.

```sh
cp .env.example .env
pnpm install
pnpm db:up
pnpm intel migrate
pnpm intel registry:sync
pnpm intel collect                  # every daily step; safe to rerun
pnpm intel ingest:openligadb --all  # Bundesliga history, once, for cross-checks
pnpm intel replay:verify
pnpm intel report
pnpm intel status                   # exits 1 when a source is stale or a run failed
pnpm intel gate openfootball-football-json commercial
```

## Test it

```sh
pnpm db:up
pnpm check
```

## Add a source

1. Read its terms and add an entry to `src/registry/sources.ts`, citing what you read.
2. Implement `SourceAdapter` from `src/ingest/types.ts`: `plan` and `parse`.

Raw storage, dedupe, retries, throttling, budgets, and provenance come from the pipeline.

## Documents

- `docs/AUDIT.md`: what LeagueCred actually contains
- `docs/CONTRACT.md`: the read contract and how to enable it
- `docs/COVERAGE.md`: generated coverage, quality, permissions, and usage
- `docs/DATA_INVENTORY.md`: source permissions, open datasets, and the odds design
- `docs/NEWS.md`: how claims are extracted, and measured quality
- `docs/POINT_IN_TIME.md`: rules that prevent leakage
- `docs/DEPLOYMENT.md`: exact hosting steps and recovery
- `docs/M3_READINESS.md`: what a model can and cannot use
- `docs/M2_PLAN.md`: the original M2 plan
