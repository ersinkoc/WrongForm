#!/usr/bin/env bash
set -euo pipefail
umask 077

report=${1:?Provide a path for the native browser report}
work=$(mktemp -d "${TMPDIR:-/tmp}/wrongform-native-browser.XXXXXX")
children=()
postgres_started=false
cleanup() {
  local status=$?
  for child in "${children[@]}"; do kill "$child" 2>/dev/null || true; done
  for child in "${children[@]}"; do wait "$child" 2>/dev/null || true; done
  if $postgres_started; then pg_ctl -D "$work/postgres" -m fast -w stop >/dev/null || true; fi
  if ((status != 0)); then
    for service in postgres app https mailpit safari; do
      if [[ -f "$work/$service.log" ]]; then tail -60 "$work/$service.log"; fi
    done
  fi
  rm -r -- "$work"
}
trap cleanup EXIT

wait_ready() {
  local url=$1 attempt
  shift
  for ((attempt = 0; attempt < 40; attempt++)); do
    if curl --silent --fail --max-time 4 "$@" "$url" >/dev/null; then return; fi
    sleep 1
  done
  printf 'Timed out waiting for %s\n' "$url" >&2
  return 1
}

read -r db_port app_port https_port mail_port smtp_port driver_port < <(node --input-type=module <<'JS'
import { createServer } from 'node:net'
import { once } from 'node:events'
const servers = Array.from({ length: 6 }, () => createServer().listen(0, '127.0.0.1'))
await Promise.all(servers.map(server => once(server, 'listening')))
process.stdout.write(servers.map(server => server.address().port).join(' ') + '\n')
for (const server of servers) server.close()
JS
)

database_file=${WRONGFORM_NATIVE_PROOF_DATABASE_FILE:-"$work/database-url"}
if [[ -z ${WRONGFORM_NATIVE_PROOF_DATABASE_FILE:-} ]]; then
  database_password=$(node -p 'require("node:crypto").randomBytes(24).toString("base64url")')
  printf '%s\n' "$database_password" >"$work/postgres-password"
  initdb -D "$work/postgres" -U wrongform --locale=C --encoding=UTF8 --auth-local=trust --auth-host=scram-sha-256 \
    --pwfile="$work/postgres-password" >/dev/null
  pg_ctl -D "$work/postgres" -l "$work/postgres.log" -o "-h 127.0.0.1 -p $db_port" -w start >/dev/null
  postgres_started=true
  printf 'postgres://wrongform:%s@127.0.0.1:%s/postgres\n' "$database_password" "$db_port" >"$database_file"
fi

cat >"$work/cert.conf" <<'EOF'
[req]
prompt = no
distinguished_name = subject
x509_extensions = extensions
[subject]
CN = WrongForm test fixture
[extensions]
subjectAltName = IP:127.0.0.1
basicConstraints = critical,CA:TRUE
extendedKeyUsage = serverAuth
EOF
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -config "$work/cert.conf" \
  -keyout "$work/tls.key" -out "$work/tls.crt" >/dev/null 2>&1
origin="https://127.0.0.1:$https_port"
mail_url="http://127.0.0.1:$mail_port"
driver_url="http://127.0.0.1:$driver_port"
cat >"$work/Caddyfile" <<EOF
{
  admin off
  auto_https disable_redirects
  servers {
    protocols h1 h2
  }
}
$origin {
  bind 127.0.0.1
  tls "$work/tls.crt" "$work/tls.key"
  reverse_proxy 127.0.0.1:$app_port {
    transport http {
      keepalive 4s
    }
  }
}
EOF

node tooling/wrongform-cli/test/native-browser-installation.ts bootstrap "$work" "$database_file" "$origin"
mailpit --listen "127.0.0.1:$mail_port" --smtp "127.0.0.1:$smtp_port" --disable-version-check >"$work/mailpit.log" 2>&1 &
children+=("$!")
caddy run --config "$work/Caddyfile" --adapter caddyfile >"$work/https.log" 2>&1 &
children+=("$!")
WRONGFORM_SECURITY_TRUSTED_PROXIES='["127.0.0.1"]' \
WRONGFORM_SMTP_URL="smtp://127.0.0.1:$smtp_port" WRONGFORM_SMTP_FROM='native-forms@example.test' \
node tooling/wrongform-cli/dist/cli.js serve --host 127.0.0.1 --port "$app_port" \
  --directory deploy --config-file "$work/config.json" --database-url-file "$database_file" \
  --admin-directory apps/admin/dist --runtime-directory apps/runtime/dist >"$work/app.log" 2>&1 &
children+=("$!")
wait_ready "$origin/readyz" --cacert "$work/tls.crt"
wait_ready "$mail_url/readyz"
node tooling/wrongform-cli/test/native-browser-installation.ts seed "$work" "$database_file" "$origin"

if [[ -z ${WRONGFORM_NATIVE_PROOF_FIREFOX:-} ]]; then
  safari_args=(--port "$driver_port")
  if [[ -n ${WRONGFORM_NATIVE_IOS_DEVICE:-} ]]; then
    openssl x509 -in "$work/tls.crt" -outform DER -out "$work/tls.cer"
    xcrun simctl keychain "$WRONGFORM_NATIVE_IOS_DEVICE" add-root-cert "$work/tls.cer"
    printf 'Installed the test HTTPS certificate on the iOS Simulator.\n'
    startup_page="http://127.0.0.1:$app_port/healthz"
    wait_ready "$startup_page"
    if [[ ${WRONGFORM_NATIVE_IOS_HEALTH_THROUGH_DRIVER:-${WRONGFORM_NATIVE_IOS_BOOT_WITH_SIMCTL:-0}} != 1 ]]; then
      for open_attempt in 1 2; do
        if startup_output=$(LC_ALL=C xcrun simctl openurl "$WRONGFORM_NATIVE_IOS_DEVICE" "$startup_page" 2>&1); then
          break
        else
          startup_status=$?
        fi
        printf '%s\n' "$startup_output" >&2
        if [[ $open_attempt == 2 || $startup_output != *'(domain=NSPOSIXErrorDomain, code=60)'* ]]; then
          exit "$startup_status"
        fi
        printf 'Retrying the loopback health page after the iOS Simulator open timeout.\n'
      done
      printf 'Asked the iOS Simulator to open the loopback health page.\n'
    fi
    safari_args+=(--diagnose)
  fi
  /usr/bin/safaridriver "${safari_args[@]}" >"$work/safari.log" 2>&1 &
  children+=("$!")
  wait_ready "$driver_url/status"
fi
WRONGFORM_NATIVE_IOS_STARTUP_PAGE="${startup_page:-}" NODE_EXTRA_CA_CERTS="$work/tls.crt" node apps/admin/test/e2e/company-native-safari.e2e.ts \
  "$report" "$work/browser-fixture.json" "$origin" "$mail_url" "$driver_url"
