# Deployment and recovery

**Status: not deployed.** Nothing here has been run against Neon or GitHub, because that needs accounts and authorization M2 did not have. The pipeline was tested from an empty local database, running as CI would. Check each step as you go.

## Costs and limits

| Service | Plan | Limit that matters | Expected use |
| --- | --- | --- | --- |
| Neon | Free, $0 | 1 GB per project, 100 CU-hours a month. Writes fail at the limit; there is no overage bill | About 100 MB now, plus about 0.6 MB a day |
| GitHub Actions | Free | Check your plan's private-repository minutes | About 2 to 5 minutes a run |
| Data sources | Free | See `docs/DATA_INVENTORY.md` | $0 |

Neon figures come from its docs as of 2026-11. Confirm before relying on them. Do not upgrade either plan to fix a limit without deciding to: the collector stops itself at 800 MB (`INTEL_STORAGE_LIMIT_MB`) so writes never start failing.

## What needs your authorization

1. Creating the GitHub repository and pushing.
2. Creating the Neon project.
3. Creating a branch inside LeagueCred's Neon project.
4. Adding repository secrets.

**Use the private repository option.** Public repositories have free minutes, but this repository holds third-party headlines in test fixtures, and scheduled workflows there stop after 60 days without activity.

## 1. Push the repository

```sh
cd ~/projects/sports-intel
gh repo create sariserhan/sports-intel --private --source . --push
```

## 2. Create the database

Create a new Neon project named `sports-intel`, separate from LeagueCred, so its credentials cannot reach anything else.

Copy the **direct** connection string, without `-pooler` in the host. The collector's lock needs one session, which a pooler does not give.

Move what is already collected. `observed_at` cannot be recreated, so this preserves real history:

```sh
docker compose exec -T intel-db pg_dump -U intel --no-owner --no-privileges sports_intel | psql "$NEON_DIRECT_URL" -v ON_ERROR_STOP=1
```

Never commit that output. `.gitignore` excludes dump files, and `tests/unit/repo-safety.test.ts` fails on one.

## 3. Create the sanitized LeagueCred branch

Do this in LeagueCred's Neon project. Production is not modified, but the branch counts against that project's branch limit.

1. Create a branch from `main` named `intel-contract`, and copy its owner URL.
2. Empty everything the contract does not need. The script refuses production:

   ```sh
   LEAGUECRED_PROD_ENDPOINT=ep-your-production-id \
   BRANCH_OWNER_URL="$BRANCH_OWNER_URL" \
   scripts/sanitize-branch.sh
   ```

3. Install the contract and enable the reader, using a generated password:

   ```sh
   psql "$BRANCH_OWNER_URL" -v ON_ERROR_STOP=1 -f contract/leaguecred/v1/apply.sql
   psql "$BRANCH_OWNER_URL" -c "alter role sports_intel_reader login password '$(openssl rand -hex 24)'"
   ```

4. Check it. Every row must say `t`:

   ```sh
   psql "$BRANCH_READER_URL" -f contract/leaguecred/v1/verify.sql
   ```

The reader's own checks refuse an owner credential, so a wrong secret fails loudly.

**The branch does not update itself.** Refreshing means resetting it from `main`, then repeating steps 2 to 4. Until a refresh is scheduled, `status` will show LeagueCred's read time, not its data age. Neon's reset and role behaviour have not been tested.

Alternatively, skip the database connection: run `pnpm intel export:leaguecred` wherever the reader URL is available, and give the collector the file through `LEAGUECRED_EXPORT_FILE`.

## 4. Add secrets

```sh
gh secret set INTEL_DATABASE_URL          # the direct Neon URL
gh secret set LEAGUECRED_CONTRACT_URL     # the branch reader URL, never an owner URL
```

## 5. First run

```sh
gh workflow run daily-collect.yml
gh run watch
```

## 6. Confirm it works

Over seven days, `status` should show every source fresh except where a source itself is stale. `usage_snapshots` should show cost 0.

openfootball is currently stale upstream, so `status` exits 1 until it updates. The workflow treats that as information, not a failure.

## Operating it

| Task | Command |
| --- | --- |
| Run now | `gh workflow run daily-collect.yml` |
| Check health | `pnpm intel status` |
| Check usage | `pnpm intel usage` |
| Regenerate the report | `pnpm intel report` |
| Prove raw data still reproduces rows | `pnpm intel replay:verify` |
| Check a use | `pnpm intel gate <source> <purpose>` |

**Missed schedules need no action.** GitHub can delay or drop a cron run. The next run resumes from what the database holds: every missed openfootball commit, oldest first, and up to two days of GDELT windows per run. Longer gaps close over several runs.

## Recovery

| Failure | What happens | What to do |
| --- | --- | --- |
| A source is down | Its step fails and the others continue | Nothing; the next run catches up |
| Access denied | That run stops at the 403 and records it | Read the source's terms before retrying. Do not work around it |
| A source changes shape | The file is refused, and the run is `partial` | Fix the parser. Raw data is intact |
| Storage limit reached | Collection stops before any write | Decide what to do. Do not raise the limit blindly |
| Two runs overlap | The second stops with "Another collector is running" | Nothing |
| A secret leaks | Treat the credential as public | Rotate it in Neon, update the secret, then read `request_ledger` for odd activity |
| Bad code deployed | Append-only rows remain | Revert. Add a correcting row or a new parser version. Never edit history |
| Neon data lost | Rebuildable from sources, except real observation times | See below |

**Backups matter.** Fixtures can be re-collected, but `observed_at` and our record of news first-seen times cannot. That proof is what prospective evaluation rests on. Take a dump regularly and keep it outside Git:

```sh
pg_dump --no-owner --no-privileges "$NEON_DIRECT_URL" | gzip > backups/sports-intel-$(date +%F).sql.gz
```

To restore, load a dump into an empty database, run `pnpm intel migrate`, then `pnpm intel collect` to catch up. Then run `pnpm intel replay:verify`.

## Removing it

- `contract/leaguecred/v1/rollback.sql` removes the contract.
- Delete the `intel-contract` branch. LeagueCred production was never changed.
- Delete the `sports-intel` Neon project and repository.
