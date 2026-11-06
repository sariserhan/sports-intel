#!/usr/bin/env bash
# Dumps the database, restores the dump into a scratch database, and only keeps it
# if the two match. Each week a copy also goes to a private release, since workflow
# artifacts expire and a release does not.
set -euo pipefail

: "${DB_CONTAINER:?}" "${GITHUB_REPOSITORY:?}"
docker exec "$DB_CONTAINER" pg_dump -U intel --no-owner sports_intel | gzip -9 > intel-state.sql.gz
ls -l intel-state.sql.gz

docker exec "$DB_CONTAINER" psql -q -U intel -d postgres -c "create database restore_check"
gunzip -c intel-state.sql.gz | docker exec -i "$DB_CONTAINER" psql -q -v ON_ERROR_STOP=1 -U intel -d restore_check > /dev/null
RESTORED_DATABASE_URL="postgresql://intel:intel@localhost:55450/restore_check" pnpm --silent intel backup:verify artifact

tag="backup-$(date -u +%G-W%V)"
if ! gh release view "$tag" --repo "$GITHUB_REPOSITORY" > /dev/null 2>&1; then
  gh release create "$tag" intel-state.sql.gz --repo "$GITHUB_REPOSITORY" --title "State backup $tag" --notes "Private weekly backup, verified by restoring it." --latest=false
  # Keep the eight newest, so storage stays small.
  gh release list --repo "$GITHUB_REPOSITORY" --limit 100 --json tagName,createdAt \
    --jq '[.[] | select(.tagName | startswith("backup-"))] | sort_by(.createdAt) | reverse | .[8:] | .[].tagName' \
    | while read -r old; do gh release delete "$old" --repo "$GITHUB_REPOSITORY" --yes --cleanup-tag; done
fi
