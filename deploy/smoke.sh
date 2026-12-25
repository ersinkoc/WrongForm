#!/bin/sh
set -eu

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
project="wrongform-smoke-$(date +%s)-$$"
export WRONGFORM_PORT=0 WRONGFORM_MAILPIT_PORT=0
mode=${1:-}
usage() {
  printf 'Usage: %s [--browser|--browser-smtp|--browser-smtp-pdf|--browser-passkey|--security-baseline] [--reuse-image]\n' "$0" >&2
  exit 2
}
[ "$#" -le 2 ] || usage
case "$mode" in
  ''|--browser|--browser-smtp|--browser-smtp-pdf|--browser-passkey|--security-baseline) ;;
  *) usage ;;
esac
case "${2:-}" in
  '') build=--build ;;
  --reuse-image)
    docker image inspect "${WRONGFORM_IMAGE:?Set WRONGFORM_IMAGE to an existing application image}" >/dev/null
    build=--no-build ;;
  *) usage ;;
esac
state=$(mktemp -d)
scanner=
scan_network=

if [ "$mode" = "--browser-passkey" ]; then
  # Keep the relying-party origin stable when the container restarts.
  WRONGFORM_PORT=$(node -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { process.stdout.write(String(s.address().port)); s.close() })')
  export WRONGFORM_PORT WRONGFORM_PUBLIC_URL="http://localhost:$WRONGFORM_PORT"
fi

compose() {
  if [ -f "$state/renderer-sandbox.json" ]; then set -- -f "$state/renderer-sandbox.json" "$@"; fi
  if [ "$mode" = "--browser-smtp-pdf" ]; then
    set -- -f "$directory/docker-compose.pdf.yml" --profile pdf "$@"
  fi
  docker compose -f "$directory/docker-compose.yml" -p "$project" --profile mail "$@"
}

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color >&2 || true; fi
  if [ -n "$scanner" ]; then docker rm -f "$scanner" >/dev/null 2>&1 || true; fi
  compose down -v --remove-orphans >&2 || true
  if [ -n "$scan_network" ]; then docker network rm "$scan_network" >/dev/null || true; fi
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

if [ "$mode" = "--browser-smtp-pdf" ]; then
  export WRONGFORM_RENDERER_TOKEN_PATH="$state/renderer-token"
  (umask 077; node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))' >"$WRONGFORM_RENDERER_TOKEN_PATH")
  if [ -n "${WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE:-}" ]; then
    renderer_sandbox=$(node -e '
      const profile = require("node:fs").realpathSync(process.argv[1])
      process.stdout.write(JSON.stringify({ services: { renderer: { security_opt: ["seccomp=" + profile] } } }))
    ' "$WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE")
    printf '%s\n' "$renderer_sandbox" >"$state/renderer-sandbox.json"
  fi
fi

if [ "$mode" = --security-baseline ]; then
  report_dir=${WRONGFORM_ZAP_REPORT_DIR:?Set WRONGFORM_ZAP_REPORT_DIR to a report directory}
  mkdir -p -- "$report_dir"
  if [ -n "${WRONGFORM_IMAGE:-}" ]; then build=--no-build; else build=--build; fi
  compose up -d "$build" --wait --wait-timeout 90 app
  scanner="$project-zap"
  scan_network="$project-passive"
  docker network create --internal "$scan_network" >/dev/null
  docker network connect --alias wrongform-fixture "$scan_network" "$(compose ps -q app)"
  result=0
  docker run --name "$scanner" --hostname zap --network "$scan_network" \
    --cap-drop ALL --security-opt no-new-privileges --memory 1g \
    --mount "type=bind,src=$directory/security/zap-passive.yaml,dst=/zap/wrongform-passive.yaml,readonly" \
    ghcr.io/zaproxy/zaproxy@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c \
    zap.sh -Xmx512m -cmd -autorun /zap/wrongform-passive.yaml || result=$?
  docker cp "$scanner:/home/zap/wrongform-zap.json" "$report_dir/wrongform-zap.json"
  if ! node "$directory/../tooling/security/passive-baseline-report.ts" "$report_dir/wrongform-zap.json" && [ "$result" -eq 0 ]; then
    result=1
  fi
  exit "$result"
fi

started=$(date +%s)
compose up -d "$build" --wait --wait-timeout 90
app="http://$(compose port app 3000)"
if [ "$mode" = "--browser-passkey" ]; then app="$WRONGFORM_PUBLIC_URL"; fi
mail="http://$(compose port mailpit 8025)"
curl --fail --silent --show-error "$app/readyz" | node -e '
  require("node:assert/strict").deepEqual(JSON.parse(require("node:fs").readFileSync(0)), { status: "ready" })
'
curl --fail --silent --show-error "$app/api/v1/openapi.json" >"$state/openapi.json"
node -e '
  require("node:assert/strict").match(JSON.parse(require("node:fs").readFileSync(0)).openapi, /^3[.]1[.]/)
' <"$state/openapi.json"
if [ -n "${WRONGFORM_OPENAPI_REPORT:-}" ]; then cp -- "$state/openapi.json" "$WRONGFORM_OPENAPI_REPORT"; fi
test "$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$app/api/platform/v1/health")" = 401
test "$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' "$app/metrics")" = 404
trace_status=$(curl --silent --show-error --request TRACE --output "$state/trace" --write-out '%{http_code}' "$app/healthz")
test "$trace_status" = 501
test ! -s "$state/trace"
curl --fail --silent --show-error --header 'Accept: text/html' "$app/admin/" | grep -q 'id="root"'
curl --fail --silent --show-error --output /dev/null "$mail/"
docker inspect --format '{{json .HostConfig.PortBindings}}' "$(compose ps -q postgres)" |
  node -e 'if (Object.keys(JSON.parse(require("node:fs").readFileSync(0)) ?? {}).length) process.exitCode = 1'
curl --fail --silent --show-error --request OPTIONS --dump-header - --output /dev/null "$app/api/public/v1/uploads" |
  tr -d '\r' | grep -qi '^tus-version: 1.0.0$'
compose exec -T app node --input-type=module -e '
  import { constants } from "node:fs"
  import { access, stat } from "node:fs/promises"
  const root = process.env.WRONGFORM_STORAGE_LOCAL_ROOT
  await access(root, constants.W_OK)
  if ((await stat(root)).mode & 0o077) throw new Error("Private storage directory is accessible to other users")
'
compose exec -T app node --input-type=module -e '
  if (process.getuid() === 0) throw new Error("Application user is root")
  for (const developmentPackage of ["typescript", "vitest", "@playwright/test", "@oxog/codeguardian"]) {
    try { import.meta.resolve(developmentPackage) } catch (error) {
      if (error.code === "ERR_MODULE_NOT_FOUND") continue
      throw error
    }
    throw new Error("Development package present: " + developmentPackage)
  }
'
compose exec -T app node --input-type=module < "$directory/check-runtime-package.mjs"
installation=/var/lib/wrongform/installation-url
compose exec -T app wrongform plugins list --database-url-file "$installation" | node -e '
  const rows = JSON.parse(require("node:fs").readFileSync(0))
  const expected = new Map([
    ["ai-anthropic", ["network:api.anthropic.com", "secrets"]],
    ["ai-ollama", []],
    ["ai-pii-guard", ["hooks:ai.afterResponse", "hooks:ai.beforeRequest"]],
    ["ai-openai", ["network:api.deepseek.com", "network:api.openai.com", "network:api.z.ai", "network:openrouter.ai", "secrets"]],
    ["analytics", []],
    ["antiabuse", ["storage:own"]],
    ["antivirus-clamav", []],
    ["audit", ["audit:capture"]],
    ["auth-magic-link", ["identity:magic-links", "jobs", "notify:send"]],
    ["auth-oidc", ["identity:oidc"]],
    ["auth-passkey", ["identity:passkeys"]],
    ["auth-password", ["identity:passwords"]],
    ["auth-saml", ["identity:saml"]],
    ["auth-scim", ["identity:scim"]],
    ["auth-totp", ["identity:totp"]],
    ["core-display", []],
    ["core-fields", []],
    ["core-functions", []],
    ["core-lints", []],
    ["core-validators", []],
    ["exports-core", []],
    ["kms-local", []],
    ["locale-de", []],
    ["locale-ee", []],
    ["locale-en", []],
    ["locale-tr", []],
    ["map-osm", []],
    ["mcp", []],
    ["notify-slack", ["network:hooks.slack.com", "secrets"]],
    ["notify-sms-netgsm", ["network:ext-api.netgsm.com.tr"]],
    ["notify-sms-twilio", ["network:api.twilio.com"]],
    ["notify-smtp", []],
    ["payment-iyzico", ["network:api.iyzipay.com", "network:sandbox-api.iyzipay.com", "secrets"]],
    ["payment-stripe", ["network:api.stripe.com", "secrets"]],
    ["pdf-chromium", []],
    ["pdf-designer", []],
    ["pdf-overlay", []],
    ["signing-pades", ["secrets"]],
    ["storage-azure", []],
    ["storage-local", []],
    ["storage-s3", []],
    ["webhooks", ["webhooks:deliver"]],
    ["workflow-core-steps", []],
  ])
  for (const row of rows) {
    const permissions = expected.get(row.id)
    if (!permissions || row.status !== "installed" ||
        JSON.stringify([...row.approvedPermissions].sort()) !== JSON.stringify(permissions)) {
      throw new Error("Unexpected installed plugin or permissions: " + row.id)
    }
    expected.delete(row.id)
  }
  if (expected.size) throw new Error("Missing installed plugins: " + [...expected.keys()].join(", "))
'
credentials='{"email":"packaging@example.test","password":"wrongform-container-test-password"}'
check_setup() {
  curl --fail --silent --show-error "$app/api/v1/setup" | node -e '
    if (JSON.parse(require("node:fs").readFileSync(0)).required !== (process.argv[1] === "true")) process.exitCode = 1
  ' "$1"
}
check_login() {
  curl --fail --silent --show-error --header 'Content-Type: application/json' --data-binary "$credentials" "$app/api/v1/auth/login" |
    node -e 'if (JSON.parse(require("node:fs").readFileSync(0)).mfaRequired !== true) process.exitCode = 1'
}
check_setup true
smtp_mailbox=
if [ "$mode" = "--browser-smtp" ] || [ "$mode" = "--browser-smtp-pdf" ]; then smtp_mailbox=$mail; fi
if [ -n "$mode" ]; then
  compose exec -T app cat /var/lib/wrongform/setup-key |
    node "$directory/smoke-browser.mjs" setup "$app" "$state/totp" "$smtp_mailbox" "$mode"
  elapsed=$(($(cat "$state/totp.first-login") - started))
  printf 'First browser login took %s seconds.\n' "$elapsed"
  test "$elapsed" -lt 300
else
  printf '%s\n' wrongform-container-test-password | compose exec -T app wrongform create-platform-admin \
    --database-url-file "$installation" --email packaging@example.test --name 'Packaging test'
  check_login
fi
check_setup false

installation_state() {
  compose exec -T app node --input-type=module -e '
    import { createHash } from "node:crypto"
    import { readFileSync, statSync } from "node:fs"
    const state = createHash("sha256")
    for (const name of ["master-key", "installation-url", "config.json", "setup-key"]) {
      const path = "/var/lib/wrongform/" + name
      if ((statSync(path).mode & 0o777) !== 0o600) throw new Error("Unexpected installation file mode")
      state.update(readFileSync(path))
    }
    process.stdout.write(state.digest("hex"))
  '
}
check_database_credentials() {
  compose exec -T app sh -ec 'cd "$(readlink -f node_modules/@wrongform/cli)"; exec node --input-type=module' \
    <"$directory/check-compose-database-credentials.mjs"
}
check_installation_mounts() {
  compose ps --all --quiet |
    xargs docker inspect --format '{{index .Config.Labels "com.docker.compose.service"}} {{json .Mounts}}' |
    node "$directory/check-compose-installation-mounts.mjs"
}
check_installation_mounts
check_database_credentials
installation_state >"$state/before"

# Recreate the containers while retaining the installation and PostgreSQL volumes.
compose down
compose up -d --wait --wait-timeout 90
app="http://$(compose port app 3000)"
if [ "$mode" = "--browser-passkey" ]; then app="$WRONGFORM_PUBLIC_URL"; fi
if [ "$mode" = "--browser-smtp" ] || [ "$mode" = "--browser-smtp-pdf" ]; then smtp_mailbox="http://$(compose port mailpit 8025)"; fi
check_installation_mounts
check_database_credentials
installation_state >"$state/after"
cmp -s "$state/before" "$state/after"
printf '%s\n' 'Generated PostgreSQL connections verified before and after container recreation.'
printf '%s\n' 'Private installation volume mounts verified before and after container recreation.'
if [ -n "$mode" ]; then
  node "$directory/smoke-browser.mjs" login "$app" "$state/totp" "$smtp_mailbox" "$mode"
else
  check_login
fi
check_setup false
compose exec -T app wrongform audit export --database-url-file "$installation" --tenant platform >"$state/audit-proof.jsonl"
compose exec -T app wrongform audit verify /dev/stdin <"$state/audit-proof.jsonl" |
  node -e 'const proof = JSON.parse(require("node:fs").readFileSync(0)); if (proof.tenantId !== null || BigInt(proof.count) < 1n) process.exitCode = 1'
printf '%s\n' 'Docker Compose deployment smoke test passed.'
