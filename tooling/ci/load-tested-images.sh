#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 4 || ! "$3" =~ ^[0-9a-f]{40}$ || ! "$4" =~ ^[1-9][0-9]*$ ]]; then
  printf 'Usage: %s IMAGE_ARCHIVE_GZIP REHEARSAL_REPORT CANDIDATE_COMMIT CI_RUN_ID\n' "$0" >&2
  exit 2
fi

archive=$1
report=$2
candidate=$3
ci_run=$4
if ! expected=$(jq -er --arg candidate "$candidate" --arg ciRun "$ci_run" '
  select(.version == 1 and .headSha == $candidate and .revision == $candidate and (.ciRunId | tostring) == $ciRun) |
  .archiveSha256 | select(test("^[0-9a-f]{64}$"))
' "$report"); then
  printf 'The rehearsal report must match the candidate and CI run.\n' >&2
  exit 1
fi

directory=$(mktemp -d)
trap 'rm -rf -- "$directory"' EXIT
gzip -dc -- "$archive" > "$directory/images.tar"
if ! printf '%s  %s\n' "$expected" "$directory/images.tar" | sha256sum --strict --check --status; then
  printf 'The tested image archive checksum does not match the rehearsal report.\n' >&2
  exit 1
fi

inspection="$(dirname -- "$0")/../../deploy/check-image-archive-candidate.sh"
actual=$(sh "$inspection" "$directory/images.tar" "$candidate")
if ! jq -e --argjson actual "$actual" '
  .configurationDigests == {application: $actual.application, renderer: $actual.renderer}
' "$report" >/dev/null; then
  printf 'The tested image configuration digests do not match the rehearsal report.\n' >&2
  exit 1
fi

docker image load --input "$directory/images.tar"
