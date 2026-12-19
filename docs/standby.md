# Sports Intel database recovery

The daily hosted workflow copies changed rows from `INTEL_DATABASE_URL` to a separate Neon project identified by `DATABASE_BACKUP_URL`. Keep both owner URLs in secrets. The existing encrypted weekly releases remain the independent restore path. A standby can replicate mistakes, so keep those releases.

## Check recovery readiness

Run `pnpm standby status` to see estimated database sizes, the snapshot time and the most recent successful verification. Run `pnpm standby verify` to check the standby against its saved fingerprint without connecting to the primary. A successful check does not advance the snapshot time. The admin System tab shows the state at publication time, which can precede that day's sync. Check GitHub Actions for sync failures.

Daily sync can lose changes since the last successful snapshot in an outage, including new bets. After 36 hours the recovery point is marked stale. A healthy standby holds a complete copy, so it does not increase primary capacity. The 1,024 MiB estimate uses PostgreSQL database size. Check Neon project usage separately for other branches, databases and network transfer.

| Primary use | Action |
| --- | --- |
| 60% | Warn in Actions. |
| 70% | Remove expired dashboard and site builds even when publishing pauses. Retain the latest build. |
| 80% | Require a recent verified copy before pruning eligible raw files. Save and compare the bytes in the standby's private archive first. The existing collection stop at 800 MiB still applies. |
| 90% | Pause dashboard publication, manual ingestion and selected research writes. Keep recovery, settlements and bet history available. |
| 95% | Raise a critical workflow failure after sync. Review a planned handover only if the other project has enough space. |

For manual hosted pruning at 80% or higher, confirm the primary with `INTEL_PRODUCTION_CONFIRM` and the standby with `INTEL_CONFIRM_BACKUP` before running `pnpm intel storage:prune --production`.

The ordinary 14-day raw-file retention policy still runs below 80%. Odds API audit files are excluded. Archive space counts toward standby capacity. Sync refuses a standby at 95% and promotion requires less than 90%. If both projects fill, reclaim space or increase capacity before switching.

## Initialize or resync

1. Use an empty project and a trusted, decrypted gzip SQL dump from a verified weekly release. Use a compatible PostgreSQL client. Keep the file outside Git with owner-only permissions. Check that the target has no existing viewer logins.
2. Set `INTEL_PRODUCTION_CONFIRM` to the **backup** endpoint's first hostname label without the pooler suffix. Run `pnpm standby init /private/seed.sql.gz --production` once. Delete the temporary decrypted file after verification.
3. Run `pnpm standby sync --production`, then `pnpm standby verify`. Store the backup URL in the Sports Intel Actions secret of the same name. Scheduled sync uses the hosted workflow's normal write access.

Sync compares ordered SHA-256 manifests of all public table rows from a consistent snapshot. Only changed groups need row comparisons. Unexpected ledger mutations, schema differences and verification failures roll back the target transaction. The site sections migration is supported for older releases. Review future migrations for both projects before rollout. A dump from a previously promoted database may contain recovery metadata. Exclude the old intel_recovery schema when preparing a clean seed and retain any archived files separately.

The 180 MiB default cap applies to changed row payloads. Digests, retries, protocol overhead and other readers also consume transfer. Hosted sync records primary socket traffic and reserves 256 MiB of estimated monthly allowance. Check the Neon console before raising `STANDBY_COPY_MIB`. A failed copy can still consume transfer.

## Planned handover and return

1. Stop all writers, migrations and scheduled jobs, including LeagueCred bet submissions. Verify both endpoints, check available capacity and run a fresh sync.
2. Set `INTEL_CONFIRM_PRIMARY` to the old primary endpoint label and `INTEL_PRODUCTION_CONFIRM` to the backup label. Run locally with `pnpm standby handover --production --writers-stopped`. It blocks public table writes on the old database, copies a final snapshot, verifies it and activates the target. If final sync fails, keep clients stopped and retry after fixing the error. Never remove the write block while another writer may be active.
3. Swap Sports Intel's owner URLs in local and deployment secrets. Update Neon monitoring credentials for the new project. Provision fresh restricted login passwords through a secure channel. Set ScoreVane's `SPORTS_INTEL_DATABASE_URL` to the new `scorevane_viewer` connection and LeagueCred's `SPORTS_INTEL_DASHBOARD_URL` to the new `leaguecred_viewer` connection. Never give either app the owner URL.
4. Check the public tabs, admin dashboard and bet history before resuming traffic. Sync back to the fenced former primary and verify it. To return, repeat the same planned handover with the roles reversed.

## Emergency outage

A timeout cannot establish exclusive ownership. Stop all clients and **isolate the former primary externally** so no writer can reconnect, even if the service comes back. If that cannot be guaranteed, leave writes stopped. Verify the standby and review exactly which bets or settlements might be missing.

After isolation, set `INTEL_ISOLATED_PROJECT` to the original Neon project ID and `INTEL_PRODUCTION_CONFIRM` to the backup endpoint label. Run `pnpm standby emergency <exact-ISO-snapshot-from-verify> --primary-isolated --production` locally only if you accept the gap. It checks the original project, reachability, fingerprint, snapshot time and capacity. The flag attests to isolation, which the CLI cannot prove. Follow the client changes above. Keep the former primary isolated and reconcile any missing writes before rebuilding a standby. Never automatically merge two divergent ledgers.
