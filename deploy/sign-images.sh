#!/bin/sh
set -eu

sbom=
if [ "${1-}" = '--sbom' ] && [ "$#" -ge 2 ]; then
  sbom=$2
  if [ ! -f "$sbom" ] || [ ! -s "$sbom" ]; then
    printf '%s\n' 'The SBOM must be a nonempty file.' >&2
    exit 1
  fi
  shift 2
fi

if [ "$#" -ne 5 ] || [ "$4" = "$5" ]; then
  printf 'Usage: %s [--sbom CYCLONEDX_FILE] PRIVATE_KEY TRUSTED_PUBLIC_KEY OUTPUT_DIRECTORY APPLICATION_IMAGE PDF_RENDERER_IMAGE\n' "$0" >&2
  exit 2
fi

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
case "$1" in
  /*) private_key=$1 ;;
  *) private_key=$PWD/$1 ;;
esac
if [ ! -f "$private_key" ] || [ ! -f "$2" ]; then
  printf '%s\n' 'Signing requires local private and public key files.' >&2
  exit 1
fi
parent=$(CDPATH='' cd -- "$(dirname -- "$3")" && pwd)
output=$parent/$(basename -- "$3")
if [ -e "$output" ] || [ -L "$output" ]; then
  printf 'Output already exists: %s\n' "$output" >&2
  exit 1
fi

umask 077
stage=$(mktemp -d -- "$parent/.wrongform-images.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' INT TERM

bundle=$stage/archive
mkdir -- "$bundle"
if [ -n "$sbom" ]; then
  cp -- "$sbom" "$bundle/wrongform-runtime.cdx.json"
  test -s "$bundle/wrongform-runtime.cdx.json"
fi
cosign signing-config create --out "$stage/offline-signing.json"
docker image save -o "$bundle/wrongform-images.tar" -- "$4" "$5"
(
  cd -- "$bundle"
  set -- wrongform-images.tar
  if [ -n "$sbom" ]; then
    set -- "$@" wrongform-runtime.cdx.json
  fi
  sha256sum -- "$@" > wrongform-images.sha256
)
cosign sign-blob --key "$private_key" --signing-config "$stage/offline-signing.json" \
  --bundle "$bundle/wrongform-images.sigstore.json" "$bundle/wrongform-images.sha256"
if [ -n "$sbom" ]; then
  "$directory/verify-signed-images.sh" --require-sbom "$2" "$bundle"
else
  "$directory/verify-signed-images.sh" "$2" "$bundle"
fi

mv -T -n -- "$bundle" "$output"
if [ -d "$bundle" ]; then
  printf 'Output already exists: %s\n' "$output" >&2
  exit 1
fi
printf 'Signed image archive written to %s\n' "$output"
