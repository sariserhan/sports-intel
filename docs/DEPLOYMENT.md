# Deployment and recovery

**Status: live on Neon, Free plan, Postgres 18. Daily collection runs on GitHub Actions.**

| Part | State |
| --- | --- |
| Hosted database | Neon `sports-intel`, migrated 2026-11-06. Two successful hosted runs |
| Forecast timestamps | Unchanged by the move. Checked by fingerprint |
| Recovery | A dump of Neon restored into empty Postgres 18: replay clean, fingerprints equal |
| Odds | The Odds API Starter, live |
| Scheduled run | Not yet confirmed on Neon. See `TODO.md` |
| LeagueCred contract | Not connected. Identities come from the seed |

**The secret uses the direct host, without `channel_binding`.** The collector's lock needs one session, which a pooler cannot give. The URL in a local `.env` may be the pooled one: that is fine for reads, but do not use it for `collect`.

Artifacts and weekly releases stay as backups. Hosted dumps run daily for the first week, then weekly.

## Costs and limits

| Service | Plan | Limit that matters | Expected use |
| --- | --- | --- | --- |
| Neon | Free, $0 | 1 GB per project, 100 CU-hours and 5 GB transfer a month. Over transfer or compute, the database is suspended for the month | 108 MB. Odds add about 3.5 MB a run, so about 8 months to the 800 MB stop unless reduced |
| GitHub Actions | Free | Check your plan's private-repository minutes. The token here cannot read billing | About 1 to 2 minutes a run |
| Data sources | Free | See `docs/DATA_INVENTORY.md` | $0 |

Neon figures come from its docs as of 2026-11. Confirm before relying on them. Do not upgrade either plan to fix a limit without deciding to: the collector stops itself at 800 MB (`INTEL_STORAGE_LIMIT_MB`) so writes never start failing.

## What needs you

See `docs/REQUESTS.md`. Adding the `INTEL_DATABASE_URL` secret is the whole step.

## What happens when the secret appears

`scripts/ci-prepare-hosted.sh` runs first and looks at the target:

| Target | Action |
| --- | --- |
| Empty | Restore the newest artifact, load it, then compare table counts and fingerprints. Any difference fails the run |
| Holds our data | Continue |
| Tables but no rows | Stop and open an issue |

The move was rehearsed against a stand-in owned by a non-superuser role, as Neon's is. All 180 forecasts kept their timestamps, 32 append-only triggers and the rights role survived, and the hosted backup path restored and matched. It was not run on Neon itself, so check the first hosted run closely.

Dumps taken from a hosted database omit privileges, because Neon's roles do not exist elsewhere. `scripts/restore-grants.sql` restores the grants.

## Free-tier budget

Going over Neon's transfer or compute limit suspends the database until the next month, so the collector stops first.

| Limit | Neon Free | Collector stops at | Tracked by |
| --- | --- | --- | --- |
| Storage | 1 GB | 800 MB | Database size |
| Transfer | 5 GB a month | 4 GB | Bytes measured on the socket in `transfer_log`, from 7 Nov 2026 |
| Compute | 100 CU-hours a month | 80 | Estimate from run time |
| Odds credits | 500 a month | 500, paced daily across collectors | Provider count at UTC midnight plus today’s share of remaining credits; soccer prices and scores leave four for US money lines. Unspent credits roll forward |

Hosted runs set `INTEL_METER_WIRE=1`. The transfer guard counts received bytes (`wire-out:*`) and database dumps. It excludes writes and old CSV estimates paired with measured exports. Daily and midday summaries show the remaining average daily allowance and warn at 80%. The existing collection stop remains 4,000 MiB.

### Project-wide transfer readings

Set the Actions secret `NEON_API_KEY` to a project-scoped key and the variable `NEON_PROJECT_ID` to the Sports Intel project ID. The writable `transfer:report` command samples the [Neon project endpoint](https://neon.com/docs/reference/api/projects/get-project). Its `data_transfer_bytes` reading includes external clients and may lag. With no credentials, a console reading can be recorded once with `pnpm intel transfer:log neon-total <cumulative-bytes>` using the normal production write guard. Use the current UTC month's total in bytes.

The budget adds the largest positive gap between a project reading and operations logged by that time. Repeated cumulative readings do not stack. This is a conservative estimate, and cannot attribute traffic to individual external readers. Without a reading the report explicitly shows local coverage only. Check the Neon console for the actual allowance.

### Encrypted incremental transfers

The hosted workflows derive a forecast cache key from `INTEL_STATE_KEY`. Only authenticated ciphertext goes into Actions caches. Forecast history is checked by calendar month after training eligibility filters, and benchmark prices by event after point-in-time filtering. PostgreSQL computes fresh hashes each run. Corrected groups are replaced and missing groups disappear. The export still writes a complete CSV. Forecast preparation also hands its inputs to the publisher on the same runner for up to 15 minutes. A missing snapshot triggers a fresh read. The private dashboard, ScoreVane sections and V4 results are rendered anew.

Hosted backups keep the initial seven checks and weekly schedule. Each run uses one exported PostgreSQL snapshot for pg_dump and COPY. Four large tables (`fixture_snapshots`, `odds_snapshots`, `source_artifacts`, `news_evidence`) reuse encrypted COPY rows only when all column names and the complete row hash match. The other tables and schema are dumped in full. A missing or invalid cache increases transfer on that run. It never prevents recovery. Cache files are disposable and must never be used as backups.

Every published backup is a complete encrypted SQL dump with the existing restore procedure. The workflow logs transfer, restores to scratch PostgreSQL, checks counts and fingerprints, then saves the verified backup. Neon-only extensions are excluded in `scripts/ci-save-state.sh`. Keep the weekly releases even when cache reuse is high.

## 3. Optional historical import only: create the sanitized LeagueCred branch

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

Alternatively, skip the database connection: run `pnpm intel export:leaguecred` wherever the reader URL is available, and keep the file for offline replay, not daily collection.

## 4. Check the local dashboard

The loopback dashboard serves its own read-only sports actions under `/sports/`.
They use the shared Sports Intel catalog and readers without a LeagueCred connection.
The optional published admin snapshot retains its host-specific URLs. Do not set a
LeagueCred secret for scheduled collection.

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

**Who starts the daily runs.** GitHub Actions schedules picks at 04:40 UTC and collection at 05:17 UTC. Neither needs a LeagueCred credential or export. An external dispatch can still start either early; the scheduled due check skips a successful day to avoid duplicate transfer. Schedules have historically run hours late, so check the run time before relying on morning picks.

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
gh release download backup-YYYY-Www --repo sariserhan/sports-intel --pattern intel-state.sql.gz.enc
# Encrypted since the repository went public (14 Dec 2026); the key is INTEL_STATE_KEY in .env and the repository's secrets.
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:INTEL_STATE_KEY -in intel-state.sql.gz.enc -out intel-state.sql.gz
psql "$EMPTY_DATABASE_URL" -c "create role intel_consumer nologin"
gunzip -c intel-state.sql.gz | psql "$EMPTY_DATABASE_URL" -v ON_ERROR_STOP=1
INTEL_DATABASE_URL="$EMPTY_DATABASE_URL" INTEL_PRODUCTION_CONFIRM=<endpoint id> pnpm intel --production migrate
INTEL_DATABASE_URL="$EMPTY_DATABASE_URL" pnpm intel replay:verify
```

Never commit that file. Once Neon is live, the workflow's artifact steps stop, so add a scheduled `pg_dump` to a private release first.

## Removing it

- `contract/leaguecred/v1/rollback.sql` removes the contract.
- Delete the `intel-contract` branch. LeagueCred production was never changed.
- Delete the `sports-intel` Neon project and repository.

## Writing to production by hand

A `.env` can point anywhere, so `pnpm intel` opens any remote database read-only, in the session itself. The hosted workflow writes normally. Local databases are unaffected.

To write by hand, pass `--production` and type out the endpoint:

```sh
INTEL_PRODUCTION_CONFIRM=<endpoint id> pnpm intel --production <command>
```

The flag alone is refused, and so is the wrong endpoint. The error names the endpoint expected. Direct `psql` and `pg_dump` are outside this guard.

Every read-only run asks the server to confirm the setting and stops if it was not applied. Neon's proxy silently dropped the first version of this guard, and two 1-byte `guard-test` rows in `transfer_log` on 6 Nov are the trace of that. They are harmless and stay on the record.

## Private dashboard

```bash
pnpm intel dashboard
```

Then open http://127.0.0.1:4310 on the same machine, and press Ctrl+C to stop. It needs no build, no hosting and no extra package. From another computer, forward the same port over SSH (`ssh -L 4310:127.0.0.1:4310 <host>`) and open http://localhost:4310 there. The local port must also be 4310, or the host check refuses it.

It shows betting slips, every frozen prediction, runs, forecast quality, simulated betting, the budget and sources. Forecast quality and betting stay in separate sections.

- The slips are built on the page by fixed rules from LightGBM's frozen forecasts, for matches not yet kicked off. They are never stored, are not paper bets and belong to no study, so they cannot change either registered experiment. They are untested until forecasts settle.

- It holds a read-only database session, which the server confirms, whichever database `.env` names. It cannot write, and it does not run the pause probe, which `verify:ledger` does in hosted runs.
- It listens on 127.0.0.1 only and refuses other host names and other sites. Keep it that way, and do not deploy it or expose it beyond your own SSH session: it shows licensed odds.
- Nothing is sent anywhere, apart from reading Neon and asking `gh` for run history.
- It loads once on start and again on Refresh, at most once a minute. Looking at the page costs nothing. Each load is charged to Neon's transfer limit and is not in `transfer_log`.


### On LeagueCred's admin page

Each daily run ends with `dashboard:publish`, which adds the rendered page to `dashboard_snapshots`. LeagueCred's `/admin/sports-intel` shows the newest one to admins and answers 404 to everyone else.

- LeagueCred logs in as `leaguecred_viewer`, which can read `dashboard_snapshots`, add a row to `placed_bets` (Build a slip's Save as placed, migration 0020) without reading, changing or deleting one, and nothing else. A test checks every table and every security definer function against that login.
- The role is created by migration 0016 without a password. Its password is set once by hand and lives only in LeagueCred's `SPORTS_INTEL_DASHBOARD_URL` on Vercel:

  ```bash
  INTEL_PRODUCTION_CONFIRM=<endpoint id> pnpm intel viewer:activate ~/viewer-url --production
  (cd ../leaguecred && vercel env add SPORTS_INTEL_DASHBOARD_URL production < ~/viewer-url)
  rm ~/viewer-url
  ```

  It prints the host and what the login can read, never the password. Running it again rotates the password; update Vercel the same way.
- The page is a snapshot: it has no Refresh button, and its slips use matches not started when it was built. Running the workflow by hand rebuilds it.
- Publishing reads about 1.1 MB, logged as `wire-out:dashboard:publish`. Each admin view reads one row, about 100 KB, which is not logged.
