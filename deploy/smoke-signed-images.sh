#!/bin/sh
set -eu

if [ "$#" -ne 2 ] || [ "$1" = "$2" ]; then
  printf 'Usage: %s APPLICATION_IMAGE PDF_RENDERER_IMAGE\n' "$0" >&2
  exit 2
fi

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
for image do
  docker run --rm --init --network none -i --entrypoint node "$image" --input-type=module < "$directory/check-runtime-package.mjs"
done

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
umask 077

COSIGN_PASSWORD=$(openssl rand -base64 32)
export COSIGN_PASSWORD
cosign generate-key-pair
cosign signing-config create --out offline-signing.json
docker image save -o wrongform-images.tar -- "$1" "$2"
sha256sum wrongform-images.tar > wrongform-images.sha256
cosign sign-blob --key cosign.key --signing-config offline-signing.json \
  --bundle wrongform-images.sigstore.json wrongform-images.sha256
unset COSIGN_PASSWORD

verify_manifest() {
  cosign verify-blob --key cosign.pub --insecure-ignore-tlog \
    --bundle wrongform-images.sigstore.json "$1"
}

verify_manifest wrongform-images.sha256
sha256sum --strict --check wrongform-images.sha256

cp wrongform-images.sha256 modified.sha256
printf '\n' >> modified.sha256
if verify_manifest modified.sha256 > manifest-rejection.log 2>&1; then
  printf '%s\n' 'Cosign accepted the modified digest file' >&2
  exit 1
fi

printf '\n' >> wrongform-images.tar
if sha256sum --strict --check wrongform-images.sha256 > archive-rejection.log 2>&1; then
  printf '%s\n' 'Digest verification accepted the modified image archive' >&2
  exit 1
fi

printf '%s\n' 'Signed application and PDF renderer archive verified. Both changes were rejected.'
