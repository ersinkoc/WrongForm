#!/bin/sh
set -eu

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
project="wrongform-hsts-$(date +%s)-$$"
state=$(mktemp -d)
export WRONGFORM_PORT=0 WRONGFORM_CADDY_HTTP_PORT=0 WRONGFORM_CADDY_HTTPS_PORT=0
export WRONGFORM_CADDY_BIND=127.0.0.1 WRONGFORM_CADDY_TLS_ISSUER=internal
export WRONGFORM_CADDY_SITE=forms.example.test WRONGFORM_PUBLIC_URL=https://forms.example.test
export WRONGFORM_CADDY_HSTS_INCLUDE_SUBDOMAINS=0

compose() {
  docker compose -f "$directory/../docker-compose.yml" -f "$directory/docker-compose.yml" -p "$project" "$@"
}

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    if [ -f "$state/tls" ]; then cat "$state/tls" >&2; fi
    compose logs --no-color caddy >&2 || true
  fi
  compose down -v --remove-orphans >&2 || true
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

if [ -n "${WRONGFORM_IMAGE:-}" ]; then
  compose up -d --no-build --wait --wait-timeout 90 caddy
else
  compose up -d --build --wait --wait-timeout 90 caddy
fi

for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$state/ca.crt" 2>/dev/null; then break; fi
  sleep 1
done
test -s "$state/ca.crt"

read_header() {
  awk -v name="$1" 'tolower($1) == name ":" {
    sub(/^[^:]+: /, "")
    sub(/\r$/, "")
    print
  }' "$state/headers"
}

check_https() {
  endpoint=$(compose port caddy 443)
  port=${endpoint##*:}
  status=$(curl --silent --show-error --noproxy '*' --cacert "$state/ca.crt" --retry 4 --retry-connrefused \
    --connect-timeout 4 --max-time 10 --resolve "$WRONGFORM_CADDY_SITE:$port:127.0.0.1" \
    --dump-header "$state/headers" --output /dev/null --write-out '%{http_code}' \
    "https://$WRONGFORM_CADDY_SITE:$port$1")
  test "$status" = "$2"
  actual=$(read_header strict-transport-security)
  if [ "$actual" != "$3" ]; then
    printf 'Unexpected HSTS for %s: %s\n' "$1" "$actual" >&2
    exit 1
  fi
}

check_https /readyz 200 'max-age=31536000'

endpoint=$(compose port caddy 443)
https_port=${endpoint##*:}
tls_handshake() {
  verified_host=$1
  shift
  LC_ALL=C timeout 10s openssl s_client -connect "127.0.0.1:$https_port" \
    -servername "$WRONGFORM_CADDY_SITE" -no-CApath -no-CAstore \
    -verify_hostname "$verified_host" -verify_return_error -brief "$@" < /dev/null > "$state/tls" 2>&1
}

check_protocol() {
  protocol=$1
  shift
  if ! tls_handshake "$WRONGFORM_CADDY_SITE" -CAfile "$state/ca.crt" "$@"; then
    cat "$state/tls" >&2
    exit 1
  fi
  grep -Fxq "Protocol version: $protocol" "$state/tls"
  grep -Fxq 'Verification: OK' "$state/tls"
}

check_protocol TLSv1.2 -tls1_2
check_protocol TLSv1.3 -tls1_3
check_protocol TLSv1.3
for legacy in -tls1 -tls1_1; do
  if tls_handshake "$WRONGFORM_CADDY_SITE" -CAfile "$state/ca.crt" "$legacy" -cipher 'DEFAULT:@SECLEVEL=0'; then
    printf 'Caddy unexpectedly accepted %s\n' "$legacy" >&2
    exit 1
  fi
  grep -Fiq 'alert protocol version' "$state/tls"
done
if tls_handshake other.example.test -CAfile "$state/ca.crt"; then
  printf '%s\n' 'The fixture unexpectedly verified a different certificate name.' >&2
  exit 1
fi
grep -Fiq 'hostname mismatch' "$state/tls"
if tls_handshake "$WRONGFORM_CADDY_SITE" -no-CAfile; then
  printf '%s\n' 'The fixture unexpectedly verified without a trusted root.' >&2
  exit 1
fi
grep -Fiq 'unable to get local issuer certificate' "$state/tls"

status=$(curl --silent --show-error --noproxy '*' --cacert "$state/ca.crt" --http1.1 \
  --connect-timeout 4 --max-time 10 --resolve "$WRONGFORM_CADDY_SITE:$https_port:127.0.0.1" \
  --header 'Host: other.example.test' --output /dev/null --write-out '%{http_code}' \
  "https://$WRONGFORM_CADDY_SITE:$https_port/readyz")
test "$status" = 421

export WRONGFORM_CADDY_HSTS_INCLUDE_SUBDOMAINS=1
compose up -d --no-deps --no-build --wait --wait-timeout 30 caddy
check_https /readyz 200 'max-age=31536000; includeSubDomains'
check_https /api/v1/nonexistent-hsts-fixture 404 'max-age=31536000; includeSubDomains'

endpoint=$(compose port caddy 80)
port=${endpoint##*:}
status=$(curl --silent --show-error --noproxy '*' --connect-timeout 4 --max-time 10 \
  --resolve "$WRONGFORM_CADDY_SITE:$port:127.0.0.1" --dump-header "$state/headers" \
  --output /dev/null --write-out '%{http_code}' "http://$WRONGFORM_CADDY_SITE:$port/readyz?probe=redirect")
test "$status" = 308
test "$(read_header location)" = "https://$WRONGFORM_CADDY_SITE/readyz?probe=redirect"
test -z "$(read_header strict-transport-security)"

printf '%s\n' 'Caddy TLS protocol, hostname, HSTS and HTTP redirect verified.'
