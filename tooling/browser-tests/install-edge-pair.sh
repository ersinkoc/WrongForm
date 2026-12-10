#!/usr/bin/env bash
set -euo pipefail

destination=${1:?Provide a directory for the two Edge binaries}
catalog='https://edgeupdates.microsoft.com/api/products?view=enterprise'

if [[ $(uname -s) != Linux || $(uname -m) != x86_64 ]]; then
  echo 'The Edge pair installer requires Linux x86_64.' >&2
  exit 1
fi

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --retry 2 "$@"
}

releases=$(fetch "$catalog" | jq -ce '
  [.[] | select(.Product == "Stable") | .Releases[]
    | select(.Platform == "Linux" and .Architecture == "x64")
    | { version: .ProductVersion, artifact: (.Artifacts[] | select(.ArtifactName == "deb")) }
    | . + { parts: (.version | split(".") | map(tonumber)) }]
  | sort_by(.parts) | reverse
  | .[0] as $current
  | [$current, (first(.[] | select(.parts[0] == ($current.parts[0] - 1))) // error("Previous Edge milestone missing"))]
')

install_edge() {
  local channel=$1 index=$2
  local directory="$destination/$channel"
  local version url hash bytes installed
  read -r version url hash bytes < <(jq -r --argjson index "$index" '
    .[$index] | [.version, .artifact.Location, (.artifact.Hash | ascii_downcase), .artifact.SizeInBytes] | @tsv
  ' <<< "$releases")
  if [[ ! $version =~ ^[1-9][0-9]{0,3}(\.[0-9]+){3}$ || $url != https://packages.microsoft.com/repos/edge/* ||
        ! $hash =~ ^[a-f0-9]{64}$ || ! $bytes =~ ^[1-9][0-9]*$ ]]; then
    echo "The Edge catalog returned invalid data for $channel." >&2
    exit 1
  fi

  mkdir -p -- "$directory"
  local archive="$directory/edge.deb"
  fetch --output "$archive" "$url"
  if [[ $(stat -c '%s' -- "$archive") != "$bytes" ]]; then
    echo "Unexpected package size for Edge $version." >&2
    exit 1
  fi
  printf '%s  %s\n' "$hash" "$archive" | sha256sum --check --status
  dpkg-deb --extract "$archive" "$directory"
  rm -- "$archive"
  installed=$("$directory/opt/microsoft/msedge/msedge" --version | awk '/^Microsoft Edge / {print $3}')
  if [[ $installed != "$version" ]]; then
    echo "Expected Edge $version, received $installed." >&2
    exit 1
  fi
  printf 'Microsoft Edge %s\n' "$installed"
}

install_edge edge-current 0
install_edge edge-previous 1
