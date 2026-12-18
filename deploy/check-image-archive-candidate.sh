#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  printf 'Usage: %s IMAGE_ARCHIVE EXPECTED_COMMIT\n' "$0" >&2
  exit 2
fi

archive=$1
expected=$2
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

tar -xOf "$archive" -- manifest.json > "$work/manifest.json"
jq -er '
  select(type == "array" and length == 2) | map(.Config) |
  select(all(.[]; test("^(blobs/sha256/[0-9a-f]{64}|[0-9a-f]{64}\\.json)$"))) | .[]
' "$work/manifest.json" > "$work/config-paths"
while IFS= read -r config; do
  hash=${config##*/}
  hash=${hash%.json}
  tar -xOf "$archive" -- "$config" > "$work/config.json"
  printf '%s  %s\n' "$hash" "$work/config.json" | sha256sum --strict --check --status -
  jq -ce --arg revision "$expected" --arg id "sha256:$hash" '
    .config.Labels | select(.["org.opencontainers.image.revision"] == $revision) |
    {key: .["io.wrongform.component"], value: $id}
  ' "$work/config.json" || {
    printf '%s\n' 'An archived image has a different source revision.' >&2
    exit 1
  }
done < "$work/config-paths" > "$work/components.json"
jq -se --arg revision "$expected" '
  select(map(.key) | sort == ["application", "renderer"]) |
  from_entries | select(.application != .renderer) |
  {version: 1, revision: $revision, application: .application, renderer: .renderer}
' "$work/components.json"
