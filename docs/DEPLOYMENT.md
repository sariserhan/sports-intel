# Deployment and recovery

**Status: live on GitHub Actions, on an interim state store. Neon is not set up, and has not been tested.**

| Part | State |
| --- | --- |
| Private repository `sariserhan/sports-intel` | Live |
| CI, including leakage tests | Live |
| Daily collection, 05:17 UTC | Live, hosted run verified |
| Missed-run recovery, idempotency, alerts | Verified on GitHub |
| Forward forecasts | Live, recorded in hosted state |
| Backups | Each dump is restored and compared before it is kept. A weekly copy goes to a private release |
| Off-site restore | Tested: release `backup-2026-W45` restored in 3 seconds, replay clean |
| State between runs | **Interim:** a private workflow artifact |
| Neon | **Not created.** No login or token exists here |
| LeagueCred contract | **Not connected.** Identities come from the seed |

### The interim state store

With no `INTEL_DATABASE_URL` secret, each run restores the previous run's database from a private artifact, collects, and saves it back. The first run restored from the private `seed` release. Neither is in Git.

It works, and it was tested across runs, but know its limits:

- Artifacts last 7 days. If no run succeeds for 7 days, restore the newest weekly release by hand, or the run falls back to the seed and history since then is gone.
- A run restores the newest artifact. A dump is checked before saving, so a damaged one should not be kept, but a logically wrong run would be.
- Recovery is to the last daily or weekly copy, with no point-in-time option.

Setting the secret switches to Neon with no code change. Do the state move in step 2 below first, using the newest artifact as the source.

## Costs and limits

| Service | Plan | Limit that matters | Expected use |
| --- | --- | --- | --- |
| Neon | Free, $0 | 1 GB per project, 100 CU-hours a month. Writes fail at the limit; there is no overage bill | About 100 MB now, plus about 0.6 MB a day |
| GitHub Actions | Free | Check your plan's private-repository minutes. The token here cannot read billing | About 1 to 2 minutes a run |
| Data sources | Free | See `docs/DATA_INVENTORY.md` | $0 |

Neon figures come from its docs as of 2026-11. Confirm before relying on them. Do not upgrade either plan to fix a limit without deciding to: the collector stops itself at 800 MB (`INTEL_STORAGE_LIMIT_MB`) so writes never start failing.

## What needs you

Creating a Neon project needs an account step that cannot be done from here:

1. Sign in at console.neon.tech, or create a Free-plan account. Do not add a payment method.
2. Create a project named `sports-intel`, separate from LeagueCred.
3. Copy the **direct** connection string, without `-pooler` in the host.
4. Run `gh secret set INTEL_DATABASE_URL --repo sariserhan/sports-intel` and paste it.

Nothing else is needed for hosted collection. The LeagueCred contract in step 3 is optional, and needs a branch inside LeagueCred's own Neon project, which is your decision.

## 2. Create the database

Create a new Neon project named `sports-intel`, separate from LeagueCred, so its credentials cannot reach anything else.

Copy the **direct** connection string, without `-pooler` in the host. The collector's lock needs one session, which a pooler does not give.

Move what is already collected. `observed_at` cannot be recreated, so this preserves real history. Do it before setting the secret:

```sh
id=$(gh api "repos/sariserhan/sports-intel/actions/artifacts?name=intel-state&per_page=1" --jq '.artifacts[0].id')
gh api "repos/sariserhan/sports-intel/actions/artifacts/$id/zip" > state.zip && unzip -o state.zip
psql "$NEON_DIRECT_URL" -c "create role intel_consumer nologin"
gunzip -c intel-state.sql.gz | psql "$NEON_DIRECT_URL" -v ON_ERROR_STOP=1
rm state.zip intel-state.sql.gz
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

## 4. Add the contract secret, if used

```sh
gh secret set LEAGUECRED_CONTRACT_URL     # the branch reader URL, never an owner URL
```

## 5. Confirm it works

```sh
gh workflow run daily-collect.yml
gh run watch
```

The run summary shows row counts. They should match or exceed the last run's. `usage_snapshots` should show cost 0.

openfootball is stale upstream, so `status` exits 1 until it updates. The workflow treats that as information, not a failure.

## Alerts

A failed run opens one GitHub issue, adds later failures to it, and the next success closes it. GitHub emails the issue to you if notifications are on. Test it with:

```sh
gh workflow run daily-collect.yml -f test_alert=true
```

Quota tracking: `usage_snapshots` records database size, requests, and bytes downloaded on every run. Neon compute cannot be measured from inside, so check the Neon console once it exists. Credits for The Odds API are read from the provider's own headers into `odds_quota_log`.

A sentence disappearing from a source's licence page fails the `licenses` step, and so the run, so a person looks before relying on that source further.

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

**Backups matter.** Fixtures can be re-collected, but `observed_at`, news first-seen times, and forward predictions cannot. Prospective evaluation rests on them.

To restore from the newest weekly release:

```sh
gh release list --repo sariserhan/sports-intel
gh release download backup-YYYY-Www --repo sariserhan/sports-intel --pattern intel-state.sql.gz
psql "$EMPTY_DATABASE_URL" -c "create role intel_consumer nologin"
gunzip -c intel-state.sql.gz | psql "$EMPTY_DATABASE_URL" -v ON_ERROR_STOP=1
INTEL_DATABASE_URL="$EMPTY_DATABASE_URL" pnpm intel migrate
INTEL_DATABASE_URL="$EMPTY_DATABASE_URL" pnpm intel replay:verify
```

Never commit that file. Once Neon is live, the workflow's artifact steps stop, so add a scheduled `pg_dump` to a private release first.

## Removing it

- `contract/leaguecred/v1/rollback.sql` removes the contract.
- Delete the `intel-contract` branch. LeagueCred production was never changed.
- Delete the `sports-intel` Neon project and repository.
