#!/usr/bin/env bash
# First run against a hosted database. An empty target gets the full state, compared
# with its source before anything else happens. A target that is neither empty nor
# ours stops the run, because collecting into it would start history from nothing.
set -euo pipefail

: "${DB_CONTAINER:?}" "${INTEL_DATABASE_URL:?}" "${GITHUB_REPOSITORY:?}"
remote() { docker exec -i -e PGURL="$INTEL_DATABASE_URL" "$DB_CONTAINER" sh -c 'psql "$PGURL" '"$*"; }

# A query that fails must stop the run as a failure, not read as an answer: an empty
# reply once made a database Neon had locked look like one with no rows.
ask() {
  remote "-At -v ON_ERROR_STOP=1 -c \"$1\"" || {
    echo "Could not query the hosted database (see psql's error above; \"exceeded the quota\" means Neon has suspended it until the next billing month). Nothing was collected." >&2
    exit 1
  }
}
# Two queries: one statement cannot name a table that may not exist.
missing=$(ask "select to_regclass('public.fixture_snapshots') is null")
if [ "$missing" = "t" ]; then
  state=empty
else
  filled=$(ask "select exists (select 1 from public.fixture_snapshots)")
  if [ "$filled" = "t" ]; then state=ours; else state=hollow; fi
fi
echo "Hosted database is: $state"
case "$state" in
  ours) exit 0 ;;
  hollow) echo "Tables exist with no rows. Refusing to collect into it." >&2; exit 1 ;;
esac

scripts/ci-restore-state.sh
docker exec "$DB_CONTAINER" pg_dump -U intel --no-owner --no-privileges sports_intel | gzip -9 > migrate.sql.gz
remote "-q -c \"do \\\$\\\$ begin if not exists (select 1 from pg_roles where rolname = 'intel_consumer') then create role intel_consumer nologin; end if; end \\\$\\\$\""
gunzip -c migrate.sql.gz | remote "-q -v ON_ERROR_STOP=1" > /dev/null
remote "-q -v ON_ERROR_STOP=1" < scripts/restore-grants.sql
RESTORED_DATABASE_URL="${SERVICE_DATABASE_URL:-postgresql://intel:intel@localhost:55450/sports_intel}" pnpm --silent intel backup:verify hosted-migration
rm -f migrate.sql.gz
