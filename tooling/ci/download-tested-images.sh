#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || ! "$1" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ || ! "$2" =~ ^[1-9][0-9]{0,14}$ ]]; then
  printf 'Usage: %s OWNER/REPO CI_RUN_ID OUTPUT_DIRECTORY\n' "$0" >&2
  exit 2
fi

repository=$1
run=$2
output=$3
if ! candidate=$(gh api "repos/$repository/actions/runs/$run" |
  jq -er --arg repo "$repository" --arg run "$run" '
    select((.id | tostring) == $run and .repository.full_name == $repo and .head_repository.full_name == $repo and
      .path == ".github/workflows/ci.yml" and .head_branch == "main" and .event == "push" and
      .status == "completed" and .conclusion == "success") |
    .head_sha | select(test("^[0-9a-f]{40}$"))
  '); then
  printf 'Choose a successful main push CI run from this repository.\n' >&2
  exit 1
fi
if ! git merge-base --is-ancestor "$candidate" HEAD; then
  printf 'Choose a CI commit in this main checkout’s history.\n' >&2
  exit 1
fi

gh run download "$run" --repo "$repository" --name wrongform-tested-images --dir "$output/images" >&2
gh run download "$run" --repo "$repository" --name wrongform-archive-rehearsal --dir "$output/rehearsal" >&2
printf '%s\n' "$candidate"
