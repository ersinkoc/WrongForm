#!/usr/bin/env bash
set -euo pipefail

mode=$1
archive=$2
image=$(docker compose -f docker-compose.dev.yml config --format json | jq -er '.services.postgres.image')
platform=linux/amd64

case "$mode" in
  save)
    docker pull --platform "$platform" "$image" >&2
    docker image save --platform "$platform" "$image" | gzip -1 > "$archive"
    ;;
  load)
    if ! printf '%s  %s\n' "$3" "$archive" | sha256sum --strict --status --check; then
      printf 'PostgreSQL archive checksum does not match\n' >&2
      exit 1
    fi
    docker image load --platform "$platform" --input "$archive" >&2
    ;;
  *)
    printf 'Unknown PostgreSQL image operation: %s\n' "$mode" >&2
    exit 2
    ;;
esac

loaded_platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")
if [[ "$loaded_platform" != "$platform" ]]; then
  printf 'Expected %s for %s but got %s\n' "$platform" "$image" "$loaded_platform" >&2
  exit 1
fi

if [[ "$mode" == save ]]; then
  checksum=$(sha256sum "$archive")
  printf '%s\n' "${checksum%% *}"
else
  printf '%s\n' "$3"
fi
