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

mkdir unrelated
(
  cd unrelated
  printf '%s\n' 'Synthetic archive fixture' > wrongform-images.tar
  cp wrongform-images.tar alternate.tar
  sha256sum alternate.tar > wrongform-images.sha256
  cosign sign-blob --key ../cosign.key --signing-config ../offline-signing.json \
    --bundle wrongform-images.sigstore.json wrongform-images.sha256
)
unset COSIGN_PASSWORD

verify_archive() {
  "$directory/verify-signed-images.sh" "$work/cosign.pub" "$1"
}

require_rejection() {
  if verify_archive "$1" > "$2-rejection.log" 2>&1; then
    printf 'Archive verification accepted %s.\n' "$2" >&2
    exit 1
  fi
}

verify_archive .
require_rejection unrelated unrelated-filename

cp wrongform-images.sigstore.json original.sigstore.json
cp unrelated/wrongform-images.sigstore.json wrongform-images.sigstore.json
require_rejection . unrelated-bundle
mv original.sigstore.json wrongform-images.sigstore.json

cp wrongform-images.sha256 original.sha256
printf '\n' >> wrongform-images.sha256
require_rejection . modified-manifest
mv original.sha256 wrongform-images.sha256

printf '\n' >> wrongform-images.tar
require_rejection . modified-archive

printf '%s\n' 'Signed application and PDF renderer archive verified. All invalid cases were rejected.'
