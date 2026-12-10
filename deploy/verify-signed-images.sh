#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  printf 'Usage: %s TRUSTED_PUBLIC_KEY ARCHIVE_DIRECTORY\n' "$0" >&2
  exit 2
fi

case "$1" in
  /*) public_key=$1 ;;
  *) public_key=$PWD/$1 ;;
esac
CDPATH='' cd -- "$2"

manifest_line=$(sha256sum -- wrongform-images.tar)
if ! printf '%s\n' "$manifest_line" | cmp -s - wrongform-images.sha256; then
  printf '%s\n' 'The digest file does not match wrongform-images.tar.' >&2
  exit 1
fi

printf '%s\n' "$manifest_line" | cosign verify-blob --key "$public_key" --insecure-ignore-tlog \
  --bundle wrongform-images.sigstore.json -
