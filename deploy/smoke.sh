#!/bin/sh
set -eu

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
project="wrongform-smoke-$(date +%s)-$$"
state=$(mktemp -d)
export WRONGFORM_PORT=0 WRONGFORM_MAILPIT_PORT=0

compose() { docker compose -f "$directory/docker-compose.yml" -p "$project" --profile mail "$@"; }

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color >&2 || true; fi
  compose down -v --remove-orphans >&2 || true
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

started=$(date +%s)
compose up -d --build --wait --wait-timeout 90
app="http://$(compose port app 3000)"
mail="http://$(compose port mailpit 8025)"
curl --fail --silent --show-error "$app/readyz" | node -e 'if (JSON.parse(require("node:fs").readFileSync(0)).status !== "ready") process.exitCode = 1'
curl --fail --silent --show-error --header 'Accept: text/html' "$app/admin/" | grep -q 'id="root"'
curl --fail --silent --show-error --output /dev/null "$mail/"
docker inspect --format '{{json .HostConfig.PortBindings}}' "$(compose ps -q postgres)" |
  node -e 'if (Object.keys(JSON.parse(require("node:fs").readFileSync(0)) ?? {}).length) process.exitCode = 1'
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
installation=/var/lib/wrongform/installation-url
compose exec -T app wrongform plugins list --database-url-file "$installation" | node -e '
  const rows = JSON.parse(require("node:fs").readFileSync(0))
  const audit = rows.find(row => row.id === "audit")
  if (rows.length !== 3 || !audit || audit.status !== "installed" || !audit.approvedPermissions.includes("audit:capture")) process.exitCode = 1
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
if [ "${1:-}" = "--browser" ]; then
  compose exec -T app cat /var/lib/wrongform/setup-key |
    node "$directory/smoke-browser.mjs" setup "$app" "$state/totp"
  elapsed=$(($(date +%s) - started))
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
installation_state >"$state/before"

compose stop
compose up -d --wait --wait-timeout 90
app="http://$(compose port app 3000)"
installation_state >"$state/after"
cmp -s "$state/before" "$state/after"
if [ "${1:-}" = "--browser" ]; then
  node "$directory/smoke-browser.mjs" login "$app" "$state/totp"
else
  check_login
fi
check_setup false
printf '%s\n' 'Docker Compose deployment smoke test passed.'
