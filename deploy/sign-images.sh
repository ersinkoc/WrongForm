#!/bin/sh
set -eu

sbom=
candidate=
while [ "$#" -ge 2 ]; do
  case "$1" in
    --sbom)
      sbom=$2
      if [ ! -f "$sbom" ] || [ ! -s "$sbom" ]; then
        printf '%s\n' 'The SBOM must be a nonempty file.' >&2
        exit 1
      fi ;;
    --candidate)
      candidate=$2
      case "$candidate" in *[!0-9a-f]*) exit 2 ;; esac
      [ "${#candidate}" -eq 40 ] || exit 2 ;;
    *) break ;;
  esac
  shift 2
done
if [ -n "$candidate" ] && [ -z "$sbom" ]; then
  printf '%s\n' 'Candidate signing requires --sbom.' >&2
  exit 1
fi

if [ "$#" -ne 5 ] || [ "$4" = "$5" ]; then
  printf 'Usage: %s [--sbom CYCLONEDX_FILE] [--candidate COMMIT] PRIVATE_KEY TRUSTED_PUBLIC_KEY OUTPUT_DIRECTORY APPLICATION_IMAGE PDF_RENDERER_IMAGE\n' "$0" >&2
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
docker image save -o "$bundle/wrongform-images.tar" -- "$4" "$5"
if [ -n "$candidate" ]; then
  sh "$directory/check-image-archive-candidate.sh" "$bundle/wrongform-images.tar" "$candidate" \
    > "$bundle/wrongform-images.candidate.json"
fi
(
  cd -- "$bundle"
  set -- wrongform-images.tar
  if [ -n "$sbom" ]; then
    set -- "$@" wrongform-runtime.cdx.json
  fi
  if [ -n "$candidate" ]; then
    set -- "$@" wrongform-images.candidate.json
  fi
  sha256sum -- "$@" > wrongform-images.sha256
)
cosign signing-config create --out "$stage/offline-signing.json"
cosign sign-blob --key "$private_key" --signing-config "$stage/offline-signing.json" \
  --bundle "$bundle/wrongform-images.sigstore.json" "$bundle/wrongform-images.sha256"
if [ -n "$candidate" ]; then
  "$directory/verify-signed-images.sh" --candidate "$candidate" "$2" "$bundle"
elif [ -n "$sbom" ]; then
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
