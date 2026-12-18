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

equivalent_archive_ids() (
  local expected=$1 loaded=$2 scratch config_path configuration descriptor media_type
  scratch=$(mktemp -d) || exit 1
  trap 'rm -rf -- "$scratch"' EXIT
  gzip -dc -- "$archive" > "$scratch/image.tar" || exit 1

  config_path=$(tar -xOf "$scratch/image.tar" -- manifest.json | jq -er --arg image "$image" '
    [.[] | select(.RepoTags | index($image)) | .Config] | select(length == 1) | .[0] |
    select(test("^(blobs/sha256/[0-9a-f]{64}|[0-9a-f]{64}\\.json)$"))') || exit 1
  configuration=${config_path##*/}
  configuration=${configuration%.json}
  tar -xOf "$scratch/image.tar" -- "$config_path" > "$scratch/config.json" || exit 1
  printf '%s  %s\n' "$configuration" "$scratch/config.json" | sha256sum --strict --status --check || exit 1
  if [[ "$expected" == "sha256:$configuration" ]]; then
    descriptor=$loaded
  elif [[ "$loaded" == "sha256:$configuration" ]]; then
    descriptor=$expected
  else
    exit 1
  fi

  read_descriptor() {
    local digest=$1
    [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
    tar -xOf "$scratch/image.tar" -- "blobs/sha256/${digest#sha256:}" > "$scratch/descriptor.json" || return 1
    printf '%s  %s\n' "${digest#sha256:}" "$scratch/descriptor.json" | sha256sum --strict --status --check
  }

  media_type=$(tar -xOf "$scratch/image.tar" -- index.json | jq -er --arg digest "$descriptor" '
    [.manifests[] | select(.digest == $digest) | .mediaType] | select(length == 1) | .[0]') || exit 1
  read_descriptor "$descriptor" || exit 1
  case "$media_type" in
    application/vnd.oci.image.index.v1+json|application/vnd.docker.distribution.manifest.list.v2+json)
      descriptor=$(jq -er '
        [.manifests[] | select(.platform.os == "linux" and .platform.architecture == "amd64" and
          (.mediaType == "application/vnd.oci.image.manifest.v1+json" or .mediaType == "application/vnd.docker.distribution.manifest.v2+json"))
          | .digest] | select(length == 1) | .[0]' "$scratch/descriptor.json") || exit 1
      read_descriptor "$descriptor" || exit 1
      ;;
    application/vnd.oci.image.manifest.v1+json|application/vnd.docker.distribution.manifest.v2+json) ;;
    *) exit 1 ;;
  esac
  jq -e --arg digest "sha256:$configuration" '.config.digest == $digest' "$scratch/descriptor.json" >/dev/null
)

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
    if [[ "$image_id" != "$6" ]] && ! equivalent_archive_ids "$6" "$image_id" 2>/dev/null; then
      printf '%s\n' 'Application image ID does not match the prepared image' >&2
      exit 1
    fi
    printf '%s\n' "$image_id"
    ;;
  *)
    printf '%s\n' 'Unknown application image operation' >&2
    exit 2
    ;;
esac
