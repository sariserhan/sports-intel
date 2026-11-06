# LeagueCred read contract v1

Scripts: `contract/leaguecred/v1/apply.sql`, `verify.sql`, `rollback.sql`.

## Status

Applied and tested on a local sandbox copy of LeagueCred's development database. **Not applied to anything in production.**

## What it exposes

Schema `intel_contract_v1`: `meta`, `leagues`, `seasons`, `teams`, `team_aliases`, `memberships`, `fixtures`. No member, pick, session, account, or settlement data.

Role `sports_intel_reader`: no rights on base tables, read-only by default, 15-second statement timeout, two connections.

Before reading, the client checks for itself that the session is read-only, the role is unprivileged, and it can reach nothing outside the contract. If someone configures an owner credential, it refuses rather than quietly working.

Tested on the real 40-table schema: the role was denied on `user`, `picks`, `session`, `account`, on writes through a view, and on creating objects.

## Where to run it

| Option | LeagueCred production changes | Risk | Recommendation |
| --- | --- | --- | --- |
| Neon branch of production | None | Data is as old as the last branch reset; needs a refresh job | **Use this** |
| Directly on production | A schema and a role | Blocks any LeagueCred migration that drops or retypes a viewed column, which blocks a deploy | Avoid |

A branch keeps the "existing LeagueCred remains unchanged" gate literally true, and a credential for it cannot reach production. Neon's branch and role behaviour was not exercised in this milestone, so check it during setup.

## Enabling it, on a branch

```sh
psql "$BRANCH_OWNER_URL" -v ON_ERROR_STOP=1 -f contract/leaguecred/v1/apply.sql
psql "$BRANCH_OWNER_URL" -c "alter role sports_intel_reader login password '...'"
psql "$BRANCH_READER_URL" -f contract/leaguecred/v1/verify.sql   # every row must be true
```

Set `LEAGUECRED_CONTRACT_URL` to the reader URL, then run `pnpm intel ingest:leaguecred`.

## Versioning

A compatible addition is a new column and a minor version. Anything that removes or changes meaning is `intel_contract_v2`, installed beside v1. The reader refuses an unknown major version.

## Removing it

`rollback.sql` drops the schema and role. It touches no LeagueCred table.
