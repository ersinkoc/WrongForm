#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$repo"
protocol=${1:-oidc}
case "$protocol" in
  oidc|saml) ;;
  *) printf 'Expected oidc or saml\n' >&2; exit 2 ;;
esac
if [[ $# -gt 0 ]]; then shift; fi
fixture=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
  rm -rf -- "$fixture"
}
trap cleanup EXIT
chmod 755 "$fixture"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost' \
  -keyout "$fixture/localhost.key" -out "$fixture/localhost.crt" > "$fixture/openssl.log" 2>&1
chmod 644 "$fixture/localhost.key" "$fixture/localhost.crt"
container=$(docker run -d -m 900m -p 127.0.0.1:7443:8443 \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=fixture-manager -e KC_BOOTSTRAP_ADMIN_PASSWORD=synthetic-keycloak-manager-password \
  -v "$repo/tooling/oidc-smoke/wrongform-realm.json:/opt/keycloak/data/import/wrongform-realm.json:ro" \
  -v "$fixture/localhost.crt:/tmp/localhost.crt:ro" -v "$fixture/localhost.key:/tmp/localhost.key:ro" \
  quay.io/keycloak/keycloak:26.8.2 start-dev --hostname=https://localhost:7443 \
  --https-certificate-file=/tmp/localhost.crt --https-certificate-key-file=/tmp/localhost.key --import-realm)
if ! curl --silent --fail --retry 90 --retry-all-errors --retry-max-time 110 --retry-delay 1 --max-time 2 --cacert "$fixture/localhost.crt" \
  https://localhost:7443/realms/wrongform/.well-known/openid-configuration >/dev/null; then
  docker logs --tail 40 "$container" >&2
  exit 1
fi
pnpm exec turbo run build --filter=@wrongform/server --filter="@wrongform/plugin-auth-$protocol" --filter=@wrongform/plugin-auth-totp --concurrency=2
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_KEYCLOAK_TESTS=1 NODE_EXTRA_CA_CERTS="$fixture/localhost.crt" \
  pnpm exec vitest run --project node "packages/postgres/src/$protocol-keycloak.integration.test.ts" "$@"
