#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  printf 'Usage: %s CANDIDATE MAIN_REVISION\n' "$0" >&2
  exit 2
fi

candidate=$1
main_revision=$2
if [[ ! "$candidate" =~ ^[0-9a-f]{40}$ ]] ||
  [[ "$(git cat-file -t "$candidate" 2>/dev/null)" != commit ]] ||
  ! git merge-base --is-ancestor "$candidate" "$main_revision"; then
  printf 'Provide the complete SHA of a commit in this main revision’s history.\n' >&2
  exit 1
fi

git checkout --detach "$candidate"
