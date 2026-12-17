#!/usr/bin/env bash
# Dumps the live database, restores the dump into a scratch database, and only keeps
# it if the two match. Each week a copy also goes to a private release, since workflow
# artifacts expire. A hosted dump counts against Neon's transfer limit, so after the
# first week it runs weekly, and the artifact chain simply stops being refreshed.
set -euo pipefail

: "${DB_CONTAINER:?}" "${GITHUB_REPOSITORY:?}"
# The repository is public: anyone signed in can download a run's artifacts and anyone a release's
# files, so the dump (placed bets and stakes included) leaves this runner only encrypted.
: "${STATE_KEY:?INTEL_STATE_KEY secret is not set}"
# Extensions Neon installs for its own services (pg_session_jwt arrived with its Data
# API on 9 Nov 2026). Plain Postgres has none of them, so a dump that kept them could
# never be restored anywhere else, which is the whole point of the dump.
NEON_ONLY_EXTENSIONS=(pg_session_jwt)
tag="backup-$(date -u +%G-W%V)"
has_release=true
gh release view "$tag" --repo "$GITHUB_REPOSITORY" > /dev/null 2>&1 || has_release=false

if [ "${STATE_MODE:-artifact}" = "hosted" ]; then
  checks=$(pnpm --silent intel backup:count hosted)
  if [ "$has_release" = "true" ] && [ "$checks" -ge 7 ]; then
    echo "Hosted backup not due."
    echo "saved=false" >> "$GITHUB_OUTPUT"
    exit 0
  fi
  # pg_dump runs in the service container. The incremental COPY client runs on the host.
  received() { docker exec "$DB_CONTAINER" cat /sys/class/net/eth0/statistics/rx_bytes 2> /dev/null || echo 0; }
  before=$(received)
  DUMP_METER="$(mktemp)"
  export DUMP_METER
  trap 'rm -f "$DUMP_METER"' EXIT
  failed=0
  pnpm exec tsx scripts/hosted-dump.ts "${NEON_ONLY_EXTENSIONS[@]/#/--exclude-extension=}" | gzip -9 > intel-state.sql.gz || failed=$?
  client_bytes=$(cat "$DUMP_METER")
  dump_bytes=$(( $(received) - before + ${client_bytes:-0} ))
  if [ "$failed" -ne 0 ]; then
    pnpm --silent intel transfer:log dump "$dump_bytes" || true
    exit "$failed"
  fi
  [ "$dump_bytes" -gt 0 ] || dump_bytes=""
  kind=hosted
else
  docker exec "$DB_CONTAINER" pg_dump -U intel --no-owner sports_intel | gzip -9 > intel-state.sql.gz
  kind=artifact
fi
ls -l intel-state.sql.gz
# Counted before the restore check, not after: from 9 to 15 Nov 2026 every check failed,
# so each nightly dump went unrecorded and Neon's transfer limit was reached unseen.
pnpm --silent intel transfer:log dump "${dump_bytes:-$(gunzip -c intel-state.sql.gz | wc -c)}"

docker exec "$DB_CONTAINER" psql -q -U intel -d postgres -c "create database restore_check"
docker exec "$DB_CONTAINER" psql -q -U intel -d postgres -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'intel_consumer') then create role intel_consumer nologin; end if; end \$\$"
gunzip -c intel-state.sql.gz | docker exec -i "$DB_CONTAINER" psql -q -v ON_ERROR_STOP=1 -U intel -d restore_check > /dev/null
RESTORED_DATABASE_URL="${RESTORE_CHECK_URL:-postgresql://intel:intel@localhost:55450/restore_check}" pnpm --silent intel backup:verify "$kind"
openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:STATE_KEY -in intel-state.sql.gz -out intel-state.sql.gz.enc
rm -f intel-state.sql.gz
echo "saved=true" >> "$GITHUB_OUTPUT"

if [ "$has_release" = "false" ]; then
  gh release create "$tag" intel-state.sql.gz.enc --repo "$GITHUB_REPOSITORY" --title "State backup $tag" --notes "Weekly backup, verified by restoring it; encrypted with INTEL_STATE_KEY (see docs/DEPLOYMENT.md)." --latest=false
  # Keep the eight newest, so storage stays small.
  gh release list --repo "$GITHUB_REPOSITORY" --limit 100 --json tagName,createdAt \
    --jq '[.[] | select(.tagName | startswith("backup-"))] | sort_by(.createdAt) | reverse | .[8:] | .[].tagName' \
    | while read -r old; do gh release delete "$old" --repo "$GITHUB_REPOSITORY" --yes --cleanup-tag; done
fi
