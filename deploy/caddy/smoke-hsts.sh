#!/bin/sh
set -eu

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
project="wrongform-hsts-$(date +%s)-$$"
mode=${1:-}
case "$mode" in
  '') expected_proxies=2 ;;
  --upstream-tls) expected_proxies=3 ;;
  *) printf 'Usage: %s [--upstream-tls]\n' "$0" >&2; exit 2 ;;
esac
state=$(mktemp -d)
export WRONGFORM_PORT=0 WRONGFORM_CADDY_HTTP_PORT=0 WRONGFORM_CADDY_HTTPS_PORT=0
export WRONGFORM_CADDY_BIND=127.0.0.1 WRONGFORM_CADDY_TLS_ISSUER=internal
export WRONGFORM_CADDY_SITE=forms.example.test WRONGFORM_PUBLIC_URL=https://forms.example.test
export WRONGFORM_CADDY_HSTS_INCLUDE_SUBDOMAINS=0
export WRONGFORM_SECURITY_TRUSTED_PROXIES='[]'

compose() {
  if [ "$mode" = --upstream-tls ]; then set -- -f "$directory/upstream-tls.yml" "$@"; fi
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

if [ "$mode" = --upstream-tls ]; then
  export WRONGFORM_UPSTREAM_CA_FILE="$state/upstream-ca.crt" WRONGFORM_UPSTREAM_CERT_FILE="$state/app.crt"
  export WRONGFORM_UPSTREAM_KEY_FILE="$state/app.key"
  (umask 077
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj '/CN=WrongForm upstream fixture CA' \
     -keyout "$state/upstream-ca.key" -out "$WRONGFORM_UPSTREAM_CA_FILE" -days 1 2>/dev/null
   openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj '/CN=app' \
     -keyout "$WRONGFORM_UPSTREAM_KEY_FILE" -out "$state/app.csr" 2>/dev/null
   printf '%s\n' 'subjectAltName=DNS:app' 'extendedKeyUsage=serverAuth' > "$state/app.extensions"
   openssl x509 -req -in "$state/app.csr" -CA "$WRONGFORM_UPSTREAM_CA_FILE" -CAkey "$state/upstream-ca.key" -CAcreateserial \
     -extfile "$state/app.extensions" -out "$WRONGFORM_UPSTREAM_CERT_FILE" -days 1 2>/dev/null)
  # The files are disposable fixtures inside an owner-only directory.
  chmod 644 "$WRONGFORM_UPSTREAM_CA_FILE" "$WRONGFORM_UPSTREAM_CERT_FILE" "$WRONGFORM_UPSTREAM_KEY_FILE"
fi

if [ -n "${WRONGFORM_IMAGE:-}" ]; then
  compose up -d --no-build --wait --wait-timeout 90 caddy
else
  compose up -d --build --wait --wait-timeout 90 caddy
fi

compose exec -T caddy caddy adapt --config /etc/caddy/Caddyfile --adapter caddyfile > "$state/proxy.json"
compose exec -T app node --input-type=module -e '
  import assert from "node:assert/strict"
  import { readFileSync } from "node:fs"
  const pending = [JSON.parse(readFileSync(0, "utf8"))]
  let proxies = 0
  while (pending.length) {
    const value = pending.pop()
    if (!value || typeof value !== "object") continue
    if (value.handler === "reverse_proxy") {
      assert.equal(value.transport?.keep_alive?.idle_timeout, 4_000_000_000)
      proxies++
    }
    pending.push(...Object.values(value))
  }
  assert.ok(proxies >= Number(process.argv[1]))
' "$expected_proxies" < "$state/proxy.json"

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
    --header 'Accept: text/html' \
    --dump-header "$state/headers" --output /dev/null --write-out '%{http_code}' \
    "https://$WRONGFORM_CADDY_SITE:$port$1")
  test "$status" = "$2"
  actual=$(read_header strict-transport-security)
  if [ "$actual" != "$3" ]; then
    printf 'Unexpected HSTS for %s: %s\n' "$1" "$actual" >&2
    exit 1
  fi
  test "$(read_header cache-control)" = 'no-store'
  if grep -Eiq '^(([[:alnum:]-]+-)?cdn-cache-control|surrogate-control|x-accel-expires|expires):' "$state/headers"; then
    printf 'Unexpected intermediary cache directive for %s\n' "$1" >&2
    exit 1
  fi
}

check_https /readyz 200 'max-age=31536000'
for path in /admin/assets /_runtime/assets /_plugins; do
  check_https "$path" 404 'max-age=31536000'
  check_https "$path/" 404 'max-age=31536000'
done

endpoint=$(compose port caddy 443)
https_port=${endpoint##*:}
tls_handshake() {
  tls_sni=$1
  verified_host=$2
  shift 2
  LC_ALL=C timeout 10s openssl s_client -connect "127.0.0.1:$https_port" \
    -servername "$tls_sni" -no-CApath -no-CAstore \
    -verify_hostname "$verified_host" -verify_return_error -brief "$@" < /dev/null > "$state/tls" 2>&1
}

check_protocol() {
  tls_hostname=$1
  protocol=$2
  shift 2
  if ! tls_handshake "$tls_hostname" "$tls_hostname" -CAfile "$state/ca.crt" "$@"; then
    cat "$state/tls" >&2
    exit 1
  fi
  grep -Fxq "Protocol version: $protocol" "$state/tls"
  grep -Fxq 'Verification: OK' "$state/tls"
}

check_cipher_suites() {
  cipher_hostname=$1
  for cipher in ECDHE-ECDSA-AES128-GCM-SHA256 ECDHE-ECDSA-AES256-GCM-SHA384 ECDHE-ECDSA-CHACHA20-POLY1305; do
    check_protocol "$cipher_hostname" TLSv1.2 -tls1_2 -cipher "$cipher"
    grep -Fxq "Ciphersuite: $cipher" "$state/tls"
  done
  for cipher in TLS_AES_128_GCM_SHA256 TLS_AES_256_GCM_SHA384 TLS_CHACHA20_POLY1305_SHA256; do
    check_protocol "$cipher_hostname" TLSv1.3 -tls1_3 -ciphersuites "$cipher"
    grep -Fxq "Ciphersuite: $cipher" "$state/tls"
  done
  check_protocol "$cipher_hostname" TLSv1.3
  if tls_handshake "$cipher_hostname" "$cipher_hostname" -CAfile "$state/ca.crt" \
    -tls1_2 -cipher 'ECDHE-ECDSA-AES128-SHA:ECDHE-ECDSA-AES256-SHA'; then
    printf 'Caddy accepted a CBC-only TLS 1.2 client for %s\n' "$cipher_hostname" >&2
    exit 1
  fi
  grep -Fiq 'alert handshake failure' "$state/tls"
}

check_cipher_suites "$WRONGFORM_CADDY_SITE"
for legacy in -tls1 -tls1_1; do
  if tls_handshake "$WRONGFORM_CADDY_SITE" "$WRONGFORM_CADDY_SITE" -CAfile "$state/ca.crt" "$legacy" -cipher 'DEFAULT:@SECLEVEL=0'; then
    printf 'Caddy unexpectedly accepted %s\n' "$legacy" >&2
    exit 1
  fi
  grep -Fiq 'alert protocol version' "$state/tls"
done
if tls_handshake "$WRONGFORM_CADDY_SITE" other.example.test -CAfile "$state/ca.crt"; then
  printf '%s\n' 'The fixture unexpectedly verified a different certificate name.' >&2
  exit 1
fi
grep -Fiq 'hostname mismatch' "$state/tls"
if tls_handshake "$WRONGFORM_CADDY_SITE" "$WRONGFORM_CADDY_SITE" -no-CAfile; then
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
check_http() {
  host=$1
  uri=$2
  expected_status=$3
  expected_location=$4
  shift 4
  status=$(curl --silent --show-error --noproxy '*' --connect-timeout 4 --max-time 10 \
    --resolve "$host:$port:127.0.0.1" --dump-header "$state/headers" --output /dev/null \
    --write-out '%{http_code}' "$@" "http://$host:$port$uri")
  if [ "$status" != "$expected_status" ] || [ "$(read_header location)" != "$expected_location" ]; then
    printf 'Unexpected cleartext response for %s%s: %s\n' "$host" "$uri" "$status" >&2
    exit 1
  fi
  test -z "$(read_header strict-transport-security)"
  test "$(read_header cache-control)" = 'no-store'
}

check_http "$WRONGFORM_CADDY_SITE" '/admin/login?probe=redirect' 308 \
  "https://$WRONGFORM_CADDY_SITE/admin/login?probe=redirect" --header 'Accept: text/html'
check_http "$WRONGFORM_CADDY_SITE" /f/team/equipment 308 \
  "https://$WRONGFORM_CADDY_SITE/f/team/equipment" --head --header 'Accept: text/html'
check_http tenant.example.test /equipment 308 'https://tenant.example.test/equipment' --header 'Accept: text/html'
check_http "$WRONGFORM_CADDY_SITE" /admin/login 400 '' --header 'Accept: application/json'
for path in /api/v1/me /api/public/v1/uploads /readyz /metrics /files/example /admin/assets/app.js /embed.js; do
  check_http "$WRONGFORM_CADDY_SITE" "$path" 400 '' --header 'Accept: text/html'
done
check_http tenant.example.test /api/public/v1/uploads 400 '' --header 'Accept: application/json' --request OPTIONS
check_http "$WRONGFORM_CADDY_SITE" /admin/login 400 '' --header 'Accept: text/html' --data 'fixture=true'
check_http "$WRONGFORM_CADDY_SITE" /api/v1/realtime 400 '' --http1.1 --header 'Connection: Upgrade' \
  --header 'Upgrade: websocket' --header 'Sec-WebSocket-Version: 13' --header 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='

fixture_email=realtime-wss@example.test
installation=/var/lib/wrongform/installation-url
fixture_user=$(openssl rand -base64 32 |
  compose exec -T app wrongform create-platform-admin --database-url-file "$installation" --email "$fixture_email" --name 'Realtime smoke editor')
seed=$(compose exec -T app wrongform seed-demo --database-url-file "$installation" --owner-email "$fixture_email")
compose exec -T -e WRONGFORM_SMOKE_CADDY_CA="$(cat "$state/ca.crt")" app node --input-type=module - \
  "$WRONGFORM_CADDY_SITE" "$fixture_user" "$seed" < "$directory/smoke-realtime.mjs"

limit_path='/api/v1/auth/saml/providers?tenant=proxy-fixture'
endpoint=$(compose port caddy 443)
https_port=${endpoint##*:}

edge_limit_remaining() {
  curl --fail --silent --show-error --noproxy '*' --cacert "$state/ca.crt" \
    --connect-timeout 4 --max-time 10 --resolve "$WRONGFORM_CADDY_SITE:$https_port:127.0.0.1" \
    --dump-header "$state/headers" --output /dev/null "$@" \
    "https://$WRONGFORM_CADDY_SITE:$https_port$limit_path" && read_header ratelimit-remaining
}

internal_limit_remaining() {
  compose exec -T app node --input-type=module -e '
    import assert from "node:assert/strict"
    import { readFileSync } from "node:fs"
    import { get } from "node:https"

    const [hostname, path] = process.argv.slice(1)
    const response = await new Promise((resolve, reject) => get({
      hostname: "caddy", servername: hostname, headers: { Host: hostname }, path,
      ca: readFileSync(0), signal: AbortSignal.timeout(10_000),
    }, resolve).once("error", reject))
    response.resume()
    assert.equal(response.statusCode, 200)
    assert.match(response.headers["ratelimit-remaining"], /^\d+$/u)
    process.stdout.write(response.headers["ratelimit-remaining"])
  ' "$WRONGFORM_CADDY_SITE" "$limit_path" < "$state/ca.crt"
}

without_trust=$(edge_limit_remaining)
test "$(internal_limit_remaining)" -eq "$((without_trust - 1))"
proxy_address=$(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(compose ps -q caddy)")
test -n "$proxy_address"
export WRONGFORM_SECURITY_TRUSTED_PROXIES="[\"$proxy_address\"]"
compose up -d --force-recreate --no-deps --no-build --wait --wait-timeout 60 app
with_trust=$(edge_limit_remaining)
test "$with_trust" -eq "$without_trust"
test "$(edge_limit_remaining --header 'X-Forwarded-For: 198.51.100.27')" -eq "$((with_trust - 1))"
test "$(internal_limit_remaining)" -eq "$with_trust"
printf '%s\n' 'Caddy client rate limits verified with the default and explicit proxy trust.'

if [ "$mode" = --upstream-tls ]; then
  compose exec -T postgres psql -X -q -v ON_ERROR_STOP=1 -U wrongform -d wrongform <<'SQL'
INSERT INTO core.plans (id, name, limits) VALUES ('tls-fixture', 'TLS fixture', '{}');
INSERT INTO core.tenants (id, slug, name, status, plan_id)
VALUES ('tnt_00000000000000000000000002', 'tls-fixture', 'TLS fixture', 'active', 'tls-fixture');
INSERT INTO core.tenant_domains (id, tenant_id, hostname, verification_token_hash, verified_at)
VALUES ('dom_00000000000000000000000003', 'tnt_00000000000000000000000002', 'tenant.example.test', repeat('0', 64), now());
SQL
  endpoint=$(compose port caddy 443)
  https_port=${endpoint##*:}
  status=$(curl --silent --show-error --noproxy '*' --cacert "$state/ca.crt" \
    --connect-timeout 4 --max-time 10 --resolve "tenant.example.test:$https_port:127.0.0.1" \
    --dump-header "$state/headers" --output /dev/null --write-out '%{http_code}' \
    "https://tenant.example.test:$https_port/admin/")
  test "$status" = 303
  test "$(read_header location)" = "https://$WRONGFORM_CADDY_SITE/admin/"
  check_cipher_suites tenant.example.test

  endpoint=$(compose port app 3000)
  app_port=${endpoint##*:}
  if curl --silent --noproxy '*' --max-time 5 "http://127.0.0.1:$app_port/readyz" > /dev/null; then
    printf '%s\n' 'The app unexpectedly accepted cleartext.' >&2
    exit 1
  fi

  export WRONGFORM_UPSTREAM_CA_FILE="$state/ca.crt"
  compose up -d --force-recreate --no-deps --no-build --wait --wait-timeout 30 caddy
  endpoint=$(compose port caddy 443)
  https_port=${endpoint##*:}
  status=$(curl --silent --show-error --noproxy '*' --cacert "$state/ca.crt" \
    --connect-timeout 4 --max-time 10 --resolve "$WRONGFORM_CADDY_SITE:$https_port:127.0.0.1" \
    --output /dev/null --write-out '%{http_code}' "https://$WRONGFORM_CADDY_SITE:$https_port/readyz")
  test "$status" = 502
  if compose exec -T caddy wget -S -O /dev/null \
    'http://127.0.0.1:3010/api/internal/tls/allowed?domain=tenant.example.test' > "$state/permission" 2>&1; then
    printf '%s\n' 'The permission callback unexpectedly accepted an untrusted upstream.' >&2
    exit 1
  fi
  grep -Fq '502 Bad Gateway' "$state/permission"
  printf '%s\n' 'Caddy authenticated both HTTPS upstreams and failed closed on an untrusted CA.'
fi

printf '%s\n' 'Caddy TLS, HSTS, browser redirects and cleartext request refusals verified.'
