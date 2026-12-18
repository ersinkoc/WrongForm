#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 4 || ! "$3" =~ ^[0-9a-f]{40}$ ]]; then
  printf '%s\n' 'Usage: application-image.sh save|load IMAGE REVISION ARCHIVE [ARCHIVE_SHA256 IMAGE_ID]' >&2
  exit 2
fi

mode=$1
image=$2
revision=$3
archive=$4

verify_image() {
  local metadata platform actual_revision component id
  metadata=$(docker image inspect --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "io.wrongform.component"}} {{.Id}}' -- "$image")
  read -r platform actual_revision component id <<< "$metadata"
  if [[ "$platform" != linux/amd64 || "$actual_revision" != "$revision" || "$component" != application ||
    ! "$id" =~ ^sha256:[0-9a-f]{64}$ ]]; then
    printf '%s\n' 'Application image metadata does not match the candidate revision, component or platform' >&2
    return 1
  fi
  printf '%s\n' "$id"
}

case "$mode" in
  save)
    test "$#" -eq 4
    image_id=$(verify_image)
    docker image save -- "$image" | gzip -1 > "$archive"
    checksum=$(sha256sum -- "$archive")
    printf 'archive-sha256=%s\nimage-id=%s\n' "${checksum%% *}" "$image_id"
    ;;
  load)
    test "$#" -eq 6
    if [[ ! "$5" =~ ^[0-9a-f]{64}$ || ! "$6" =~ ^sha256:[0-9a-f]{64}$ ]]; then
      printf '%s\n' 'Expected a prepared application archive checksum and image ID' >&2
      exit 2
    fi
    if ! printf '%s  %s\n' "$5" "$archive" | sha256sum --strict --status --check; then
      printf '%s\n' 'Application archive checksum does not match' >&2
      exit 1
    fi
    docker image load --input "$archive" >&2
    image_id=$(verify_image)
    if [[ "$image_id" != "$6" ]]; then
      printf '%s\n' 'Application image ID does not match the prepared image' >&2
      exit 1
    fi
    ;;
  *)
    printf '%s\n' 'Unknown application image operation' >&2
    exit 2
    ;;
esac
