#!/bin/sh
set -eu

require_sbom=false
if [ "${1-}" = '--require-sbom' ]; then
  require_sbom=true
  shift
fi

if [ "$#" -ne 2 ]; then
  printf 'Usage: %s [--require-sbom] TRUSTED_PUBLIC_KEY ARCHIVE_DIRECTORY\n' "$0" >&2
  exit 2
fi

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

manifest=$(sha256sum -- "$@")
if ! printf '%s\n' "$manifest" | cmp -s - wrongform-images.sha256; then
  printf '%s\n' 'The digest file does not match the archive contents.' >&2
  exit 1
fi

printf '%s\n' "$manifest" | cosign verify-blob --key "$public_key" --insecure-ignore-tlog \
  --bundle wrongform-images.sigstore.json -
