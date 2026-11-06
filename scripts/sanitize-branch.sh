#!/usr/bin/env bash
# Sanitizes a Neon branch of LeagueCred. Destructive, so it refuses to run unless
# it is given the production endpoint to compare against and the target differs.
#
#   LEAGUECRED_PROD_ENDPOINT=ep-xxxx BRANCH_OWNER_URL=postgresql://... scripts/sanitize-branch.sh
set -euo pipefail

: "${BRANCH_OWNER_URL:?Set BRANCH_OWNER_URL to the branch owner connection string.}"
: "${LEAGUECRED_PROD_ENDPOINT:?Set LEAGUECRED_PROD_ENDPOINT to the production ep-... id, so it can be refused.}"

if [[ "$BRANCH_OWNER_URL" == *"$LEAGUECRED_PROD_ENDPOINT"* ]]; then
  echo "Refusing: BRANCH_OWNER_URL is the production endpoint." >&2
  exit 1
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PGOPTIONS="-c intel.branch_confirmed=yes" psql "$BRANCH_OWNER_URL" -v ON_ERROR_STOP=1 -q -f "$here/contract/leaguecred/v1/sanitize.sql"
echo "Sanitized."
