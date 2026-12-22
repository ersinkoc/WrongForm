#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 4 || ! "$1" =~ ^[a-z0-9.-]+(:[0-9]+)?(/[a-z0-9._-]+)+$ ||
  ! "$2" =~ ^0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$ ]]; then
  printf 'Usage: %s REGISTRY/OWNER 0.x.VERSION REHEARSAL_REPORT OUTPUT_DIRECTORY\n' "$0" >&2
  exit 2
fi

namespace=$1
version=$2
report=$3
output=$4
directory=$(mktemp -d)
trap 'rm -rf -- "$directory"' EXIT

# Read the image configuration that the registry serves for linux/amd64.
registry_configuration() {
  local repository=$1 manifest
  manifest=$(docker buildx imagetools inspect --raw "$1$2") || return 1
  if jq -e 'has("manifests")' <<< "$manifest" >/dev/null; then
    local platform
    platform=$(jq -er '[.manifests[] | select(.platform.os == "linux" and .platform.architecture == "amd64") | .digest] |
      select(length == 1) | .[0]' <<< "$manifest") || return 1
    manifest=$(docker buildx imagetools inspect --raw "$repository@$platform") || return 1
  fi
  jq -er '.config.digest | select(test("^sha256:[0-9a-f]{64}$"))' <<< "$manifest"
}

publish() {
  local component=$1 source=$2 repository=$namespace/$3 expected actual digest
  local target=$repository:$version
  expected=$(jq -er --arg component "$component" '.configurationDigests[$component] | select(test("^sha256:[0-9a-f]{64}$"))' "$report")

  if docker buildx imagetools inspect --raw "$target" > "$directory/existing" 2> "$directory/error"; then
    if [[ "$(registry_configuration "$repository" ":$version")" != "$expected" ]]; then
      printf '%s already holds a different image.\n' "$target" >&2
      return 1
    fi
  elif ! grep -Eqi 'not found|manifest unknown|name unknown' "$directory/error"; then
    cat "$directory/error" >&2
    printf 'Could not determine whether %s exists.\n' "$target" >&2
    return 1
  else
    docker image tag "$source" "$target"
    docker image push "$target" >&2
  fi

  digest=$(docker buildx imagetools inspect --format '{{.Manifest.Digest}}' "$target")
  if [[ ! "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    printf 'The registry returned no digest for %s.\n' "$target" >&2
    return 1
  fi
  actual=$(registry_configuration "$repository" "@$digest")
  if [[ "$actual" != "$expected" ]]; then
    printf 'The published %s configuration does not match the tested image.\n' "$component" >&2
    return 1
  fi
  printf '%s@%s\n' "$repository" "$digest" > "$directory/wrongform-$component-digest.txt"
}

publish application wrongform:ci-deployment wrongform
publish renderer wrongform-renderer:ci-distribution wrongform-renderer
mkdir -p -- "$output"
mv -- "$directory/wrongform-application-digest.txt" "$directory/wrongform-renderer-digest.txt" "$output/"
