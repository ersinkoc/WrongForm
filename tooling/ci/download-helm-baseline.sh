#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || ! "$1" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ ||
  ! "$2" =~ ^v?0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$ ]]; then
  printf 'Usage: bash %s OWNER/REPO 0.x.TAG OUTPUT_DIRECTORY\n' "$0" >&2
  exit 2
fi

repository=$1
tag=$2
output=$3
directory=$(mktemp -d)
trap 'rm -rf -- "$directory"' EXIT

gh api "repos/$repository/releases/tags/$tag" |
  jq --arg requestedTag "$tag" '. + {requestedTag: $requestedTag}' > "$directory/baseline-release.json"
asset=$(jq -er --arg tag "$tag" '
  select(.tag_name == $tag and .draft == false and (.published_at | type == "string")) |
  [.assets[] | select(.name == "wrongform-application-digest.txt")] | select(length == 1) | .[0] |
  select(.state == "uploaded" and .size > 0 and .size <= 1024) |
  .id | tostring | select(test("^[1-9][0-9]{0,14}$"))' "$directory/baseline-release.json")
gh api "repos/$repository/releases/assets/$asset" -H 'Accept: application/octet-stream' > "$directory/wrongform-application-digest.txt"

mkdir -p -- "$output"
mv -- "$directory/baseline-release.json" "$directory/wrongform-application-digest.txt" "$output/"
