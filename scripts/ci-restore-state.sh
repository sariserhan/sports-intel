#!/usr/bin/env bash
# Restores the newest state artifact, or the seed release on the very first run.
# A run that cannot find either stops: starting empty would silently lose history.
set -euo pipefail

: "${GITHUB_REPOSITORY:?}" "${DB_CONTAINER:?}" "${STATE_KEY:?INTEL_STATE_KEY secret is not set}"
docker exec "$DB_CONTAINER" psql -q -U intel -d sports_intel -c "create role intel_consumer nologin"

latest=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=intel-state&per_page=30" \
  --jq '[.artifacts[] | select(.expired | not)] | sort_by(.created_at) | last | .id // empty')

if [ -n "$latest" ]; then
  echo "Restoring artifact $latest"
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts/$latest/zip" > state.zip
  unzip -o -q state.zip
else
  echo "No artifact yet. Restoring the seed release."
  gh release download seed --repo "$GITHUB_REPOSITORY" --pattern 'intel-state.sql.gz.enc' --clobber
fi

# Saved encrypted (the repository is public); see ci-save-state.sh.
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:STATE_KEY -in intel-state.sql.gz.enc -out intel-state.sql.gz
gunzip -c intel-state.sql.gz | docker exec -i "$DB_CONTAINER" psql -q -v ON_ERROR_STOP=1 -U intel -d sports_intel > /dev/null
docker exec "$DB_CONTAINER" psql -At -U intel -d sports_intel -c "select 'restored fixtures: ' || count(*) from fixture_snapshots"
rm -f state.zip intel-state.sql.gz intel-state.sql.gz.enc
