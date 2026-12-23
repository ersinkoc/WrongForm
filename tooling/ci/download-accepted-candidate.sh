#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 4 || ! "$1" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ || ! "$2" =~ ^[0-9a-f]{40}$ || ! "$3" =~ ^[1-9][0-9]{0,14}$ ]]; then
  printf 'Usage: %s OWNER/REPO COMMIT CI_RUN_ID OUTPUT_DIRECTORY\n' "$0" >&2
  exit 2
fi

repository=$1
candidate=$2
ci_run=$3
output=$4
directory=$(mktemp -d)
trap 'rm -rf -- "$directory"' EXIT

# The evidence workflow succeeds only for an accepted candidate. Its run can start from a later main commit.
runs=$(gh api --method GET "repos/$repository/actions/workflows/release.yml/runs" \
  -f branch=main -f event=workflow_dispatch -f status=success -F per_page=20 |
  jq -r --arg repo "$repository" '.workflow_runs[] |
    select(.head_branch == "main" and .conclusion == "success" and .head_repository.full_name == $repo) | .id | numbers')

for run in $runs; do
  if ! gh run download "$run" --repo "$repository" --name wrongform-release-candidate --dir "$directory/$run" >&2; then
    printf 'Candidate report unavailable in run %s.\n' "$run" >&2
    continue
  fi
  report="$directory/$run/wrongform-release-candidate.json"
  if jq -e --arg candidate "$candidate" --argjson ci "$ci_run" '
    .candidate == $candidate and .ci.id == $ci and .automatedAcceptancePassed == true and .candidateAcceptancePassed == true
  ' "$report" >/dev/null; then
    mkdir -p -- "$output"
    mv -- "$report" "$output/"
    printf '%s\n' "$run"
    exit 0
  fi
done
printf 'No accepted candidate report covers commit %s and CI run %s.\n' "$candidate" "$ci_run" >&2
exit 1
