#!/usr/bin/env bash
set -euo pipefail

destination=${1:?Provide a directory for the two Chrome binaries}
catalog=https://googlechromelabs.github.io/chrome-for-testing
archives=https://storage.googleapis.com/chrome-for-testing-public

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'The Chrome pair installer requires Linux x86_64.' >&2
  exit 1
fi

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 2 "$@"
}

stable=$(fetch "$catalog/LATEST_RELEASE_STABLE")
if [[ ! $stable =~ ^[1-9][0-9]{0,3}(\.[0-9]+){3}$ ]]; then
  echo 'The Chrome catalog returned an invalid Stable version.' >&2
  exit 1
fi
previous_major=$((${stable%%.*} - 1))
previous=$(fetch "$catalog/LATEST_RELEASE_$previous_major")
if [[ ! $previous =~ ^[1-9][0-9]{0,3}(\.[0-9]+){3}$ || ${previous%%.*} != "$previous_major" ]]; then
  echo 'The Chrome catalog returned an invalid previous milestone.' >&2
  exit 1
fi

install_chrome() {
  local channel=$1 version=$2
  local directory="$destination/$channel"
  mkdir -p -- "$directory"
  fetch --output "$directory/chrome.zip" "$archives/$version/linux64/chrome-linux64.zip"
  unzip -oq "$directory/chrome.zip" -d "$directory"
  rm -- "$directory/chrome.zip"
  local description installed
  description=$("$directory/chrome-linux64/chrome" --version)
  installed=$(awk '{print $NF}' <<< "$description")
  if [[ $installed != "$version" ]]; then
    echo "Expected Chrome $version, received $description." >&2
    exit 1
  fi
  printf '%s\n' "$description"
}

install_chrome chrome-current "$stable"
install_chrome chrome-previous "$previous"
