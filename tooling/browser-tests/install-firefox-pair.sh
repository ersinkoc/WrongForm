#!/usr/bin/env bash
set -euo pipefail

destination=${1:?Provide a directory for the two Firefox binaries}
catalog=https://product-details.mozilla.org/1.0
releases=https://releases.mozilla.org/pub/firefox/releases
driver_version=v0.37.1
driver_hash=e815130ea95983e162ae91843b48d3a3ce991735635fce83a647afde21e09f7e

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'The Firefox pair installer requires Linux x86_64.' >&2
  exit 1
fi

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 2 "$@"
}

valid_version() {
  [[ $1 =~ ^[1-9][0-9]{0,3}(\.[0-9]+){1,2}$ ]]
}

current=$(fetch "$catalog/firefox_versions.json" | jq -er '.LATEST_FIREFOX_VERSION')
if ! valid_version "$current"; then
  echo 'The Mozilla catalog returned an invalid Firefox release.' >&2
  exit 1
fi
previous_major=$((${current%%.*} - 1))
previous=$(
  for kind in major stability; do fetch "$catalog/firefox_history_${kind}_releases.json" || exit; done |
    jq -ser --arg milestone "$previous_major" '
      map(keys[]) | map(select(startswith($milestone + ".") and test("^[0-9]+(\\.[0-9]+){1,2}$")))
      | sort_by(split(".") | map(tonumber)) | last
    '
)
if ! valid_version "$previous" || [[ ${previous%%.*} != "$previous_major" ]]; then
  echo 'The Mozilla catalog returned an invalid previous milestone.' >&2
  exit 1
fi

install_firefox() {
  local channel=$1 version=$2
  local directory="$destination/$channel"
  local archive="firefox-$version.tar.xz"
  local path="linux-x86_64/en-US/$archive"
  mkdir -p -- "$directory"
  (
    cd "$directory"
    fetch "$releases/$version/SHA512SUMS" |
      awk -v file="$path" -v archive="$archive" '$2 == file { print $1 "  " archive }' > checksum
    test -s checksum
    fetch --output "$archive" "$releases/$version/$path"
    sha512sum --check checksum
    tar -xf "$archive"
    rm -- "$archive"
    ./firefox/firefox --version
  )
}

install_firefox firefox-current "$current"
install_firefox firefox-previous "$previous"

archive="$destination/geckodriver.tar.gz"
fetch --output "$archive" "https://github.com/mozilla/geckodriver/releases/download/$driver_version/geckodriver-$driver_version-linux64.tar.gz"
printf '%s  %s\n' "$driver_hash" "$archive" | sha256sum --check
tar -xf "$archive" -C "$destination"
rm -- "$archive"
