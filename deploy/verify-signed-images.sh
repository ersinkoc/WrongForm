#!/bin/sh
set -eu

require_sbom=false
candidate=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --require-sbom) require_sbom=true; shift ;;
    --candidate)
      candidate=${2-}
      case "$candidate" in *[!0-9a-f]*) exit 2 ;; esac
      [ "${#candidate}" -eq 40 ] || exit 2
      require_sbom=true
      shift 2 ;;
    *) break ;;
  esac
done

if [ "$#" -ne 2 ]; then
  printf 'Usage: %s [--require-sbom] [--candidate COMMIT] TRUSTED_PUBLIC_KEY ARCHIVE_DIRECTORY\n' "$0" >&2
  exit 2
fi

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
case "$1" in
  /*) public_key=$1 ;;
  *) public_key=$PWD/$1 ;;
esac
CDPATH='' cd -- "$2"

set -- wrongform-images.tar
if [ "$require_sbom" = true ] || [ -e wrongform-runtime.cdx.json ] || [ -L wrongform-runtime.cdx.json ]; then
  if [ ! -f wrongform-runtime.cdx.json ] || [ ! -s wrongform-runtime.cdx.json ]; then
    printf '%s\n' 'The runtime SBOM is missing or empty.' >&2
    exit 1
  fi
  set -- "$@" wrongform-runtime.cdx.json
fi
check_candidate=false
if [ -n "$candidate" ] || [ -e wrongform-images.candidate.json ] || [ -L wrongform-images.candidate.json ]; then
  if [ ! -f wrongform-images.candidate.json ] || [ ! -s wrongform-images.candidate.json ]; then
    printf '%s\n' 'The signed candidate metadata is missing or empty.' >&2
    exit 1
  fi
  set -- "$@" wrongform-images.candidate.json
  check_candidate=true
fi

manifest=$(sha256sum -- "$@")
if ! printf '%s\n' "$manifest" | cmp -s - wrongform-images.sha256; then
  printf '%s\n' 'The digest file does not match the archive contents.' >&2
  exit 1
fi

printf '%s\n' "$manifest" | cosign verify-blob --key "$public_key" --insecure-ignore-tlog \
  --bundle wrongform-images.sigstore.json -
if [ "$check_candidate" = true ]; then
  revision=$(jq -er '.revision | select(test("^[0-9a-f]{40}$"))' wrongform-images.candidate.json)
  if [ -n "$candidate" ] && [ "$candidate" != "$revision" ]; then
    printf '%s\n' 'The signed candidate metadata does not match the requested release.' >&2
    exit 1
  fi
  verified=$(sh "$directory/check-image-archive-candidate.sh" wrongform-images.tar "$revision")
  if [ "$verified" != "$(cat wrongform-images.candidate.json)" ]; then
    printf '%s\n' 'The signed candidate metadata does not match the archived image configurations.' >&2
    exit 1
  fi
fi
