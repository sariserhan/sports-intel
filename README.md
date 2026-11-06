# Sports Intel

A sports prediction research platform, separate from LeagueCred. It can read LeagueCred's identities through a versioned read-only contract, and shares no code or database with it.

**Status: M1.** It stores match results with provenance. There is no model, so it makes no claim about accuracy or profitability.

## Rules enforced in code

- **Unverified means blocked.** A permission needs evidence, and database constraints reject the rest.
- **The paid-API limit is zero.** A paid source cannot be enabled, and the ledger rejects any non-zero spend.
- **Rights follow the origin.** A LeagueCred row of ESPN origin keeps ESPN's rights.
- **Evidence is append-only.** Triggers reject update, delete, and truncate.
- **Nothing is invented.** An absent value stays null, and an unmatched name stays unresolved.

## Run it

Needs Docker, Node 22+, and pnpm.

```sh
cp .env.example .env
pnpm install
pnpm db:up
pnpm intel migrate
pnpm intel registry:sync
pnpm intel ingest:leaguecred        # needs LEAGUECRED_CONTRACT_URL, see docs/CONTRACT.md
pnpm intel ingest:openfootball      # pass a commit SHA to pin one; run older commits first
pnpm intel resolve:teams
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
- `docs/COVERAGE.md`: generated coverage and missing data
- `docs/M2_PLAN.md`: what comes next
