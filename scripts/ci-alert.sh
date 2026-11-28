#!/usr/bin/env bash
# One open issue per problem: a failed run opens it or adds to it, and the next
# success closes it. Failures therefore reach a person, not just a log.
set -euo pipefail

: "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}"
title="${ALERT_TITLE:-Daily collection is failing}"
run="https://github.com/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
existing=$(gh issue list --repo "$GITHUB_REPOSITORY" --state open --search "\"$title\" in:title" --json number --jq '.[0].number // empty')

case "${1:-}" in
  open)
    if [ -n "$existing" ]; then
      gh issue comment "$existing" --repo "$GITHUB_REPOSITORY" --body "Failed again: $run"
    else
      gh issue create --repo "$GITHUB_REPOSITORY" --title "$title" --body "Failed run: $run"
    fi
    ;;
  close)
    if [ -n "$existing" ]; then
      gh issue close "$existing" --repo "$GITHUB_REPOSITORY" --comment "Recovered: $run"
    fi
    ;;
  *)
    echo "usage: ci-alert.sh open|close" >&2
    exit 2
    ;;
esac
