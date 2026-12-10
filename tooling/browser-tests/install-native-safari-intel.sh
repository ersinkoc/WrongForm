#!/usr/bin/env bash
set -euo pipefail

if [[ $(uname -s) != Darwin || $(uname -m) != x86_64 ]]; then
  printf 'The Intel Safari fixture requires an x86_64 macOS runner.\n' >&2
  exit 1
fi

work=$(mktemp -d "$RUNNER_TEMP/wrongform-safari-tools.XXXXXX")
bin="$work/bin"
mount="$work/postgres-image"
mkdir "$bin" "$mount"

download() {
  local url=$1 checksum=$2
  local archive="$work/${url##*/}"
  curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location \
    --retry 3 --connect-timeout 15 --max-time 180 --output "$archive" "$url" || return
  printf '%s  %s\n' "$checksum" "$archive" | shasum -a 256 -c >&2 || return
  printf '%s\n' "$archive"
}

postgres=$(download https://github.com/PostgresApp/PostgresApp/releases/download/v3.0/Postgres-3.0-19.dmg \
  403ac1942c2d505d1784e1c71f2792f88c4d8f87eb4be83a0e7db1114bacf031)
caddy=$(download https://github.com/caddyserver/caddy/releases/download/v2.11.9/caddy_2.11.9_mac_amd64.tar.gz \
  22af256a2cc45606f6bfa8786cd89130529331319665926f4e972234a658fb30)
mailpit=$(download https://github.com/axllent/mailpit/releases/download/v1.34.1/mailpit-darwin-amd64.tar.gz \
  85521713bd38f73c6fce2ffdfd756df1644f6e6e294334aa944d485e76c45d56)

tar -xzf "$caddy" -C "$bin" caddy
tar -xzf "$mailpit" -C "$bin" mailpit
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$postgres" >/dev/null
trap 'hdiutil detach "$mount" >/dev/null' EXIT
ditto "$mount/Postgres.app/Contents/Versions/19" "$work/postgres"
"$work/postgres/bin/initdb" --version
"$bin/caddy" version
"$bin/mailpit" version --no-release-check
printf '%s\n' "$work/postgres/bin" "$bin" >>"$GITHUB_PATH"
