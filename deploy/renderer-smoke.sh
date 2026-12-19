#!/bin/sh
set -eu

directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
project="wrongform-renderer-smoke-$(date +%s)-$$"
state=$(mktemp -d)
export WRONGFORM_RENDERER_TOKEN_PATH="$state/token"

compose() {
  if [ -f "$state/compose.json" ]; then set -- -f "$state/compose.json" "$@"; fi
  docker compose -f "$directory/docker-compose.yml" -p "$project" --profile pdf "$@"
}

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color renderer >&2 || true; fi
  compose down --remove-orphans >&2 || true
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
(umask 077; node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))' >"$WRONGFORM_RENDERER_TOKEN_PATH")
if [ -n "${WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE:-}" ]; then
  node -e '
    const profile = require("node:fs").realpathSync(process.argv[1])
    process.stdout.write(JSON.stringify({ services: { renderer: { security_opt: ["seccomp=" + profile] } } }))
  ' "$WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE" >"$state/compose.json"
fi

if [ -n "${WRONGFORM_RENDERER_IMAGE:-}" ]; then
  compose up -d --no-build --wait --wait-timeout 35 renderer
else
  compose up -d --build --wait --wait-timeout 35 renderer
fi

container=$(compose ps -q renderer)
docker inspect --format '{{json .HostConfig}}' "$container" | node -e '
  const host = JSON.parse(require("node:fs").readFileSync(0))
  if (Object.keys(host.PortBindings ?? {}).length || !host.ReadonlyRootfs || host.PidsLimit !== 256 || host.Memory !== 1073741824 ||
    !host.CapDrop?.includes("ALL") || host.CapAdd?.length || host.Privileged ||
    !host.SecurityOpt?.includes("no-new-privileges:true")) {
    throw new Error("Renderer container isolation or resource limits are missing")
  }
'
test "$(docker network inspect --format '{{.Internal}}' "${project}_renderer")" = true

compose exec -T renderer node --input-type=module < "$directory/check-runtime-package.mjs"

expect_startup_failure() {
  phase=$1
  shift
  if diagnostic=$(compose exec -T "$@" renderer node dist/main.js 2>&1) ||
    [ "$diagnostic" != "PDF renderer could not complete $phase." ]; then
    printf 'The renderer did not report only the expected %s failure.\n' "$phase" >&2
    exit 1
  fi
}
if [ -z "${WRONGFORM_RENDERER_IMAGE:-}" ]; then
  expect_startup_failure configuration -e WRONGFORM_RENDERER_CONCURRENCY=0
  expect_startup_failure 'TLS configuration' -e WRONGFORM_RENDERER_TLS_CERT_FILE=/tmp/fixture-missing.crt \
    -e WRONGFORM_RENDERER_TLS_KEY_FILE=/tmp/fixture-missing.key
  expect_startup_failure 'Chromium sandbox startup' -e PLAYWRIGHT_BROWSERS_PATH=/tmp/fixture-missing-browsers
fi

compose exec -T renderer node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

assert.notEqual(process.getuid(), 0)
const origin = 'http://renderer:3000'
const token = (await readFile(process.env.WRONGFORM_RENDERER_TOKEN_FILE, 'utf8')).trim()
const fixture = {
  html: '<!doctype html><meta charset="utf-8"><h1>WrongForm belge provası</h1>',
  assets: {}, paper: 'A4', orientation: 'portrait',
  marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, timeoutMs: 30_000,
}
const post = (path, data, authenticated = true) => fetch(origin + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(authenticated && { authorization: 'Bearer ' + token }) },
  body: JSON.stringify(data), signal: AbortSignal.timeout(35_000),
})
const memory = async metric => {
  try { return Number(await readFile('/sys/fs/cgroup/memory.' + metric, 'utf8')) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}
async function pdf() {
  const response = await post('/pdf', fixture)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  return bytes
}

assert.equal((await fetch(origin + '/healthz', { signal: AbortSignal.timeout(3000) })).status, 200)
assert.equal((await post('/pdf', fixture, false)).status, 401)
const initial = await pdf()
const before = await memory('current')
const after = []
for (let run = 0; run < 2; run++) {
  await Promise.all(Array.from({ length: 50 }, () => pdf()))
  after.push(await memory('current'))
}
const image = await post('/rasterize', { pdf: initial.toString('base64'), pages: [1], dpi: 72 })
assert.equal(image.status, 200)
const { pages } = await image.json()
assert.equal(pages.length, 1)
assert.equal(pages[0].page, 1)
assert.equal(Buffer.from(pages[0].png, 'base64').subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
const peak = await memory('peak')
process.stdout.write(JSON.stringify({ pdfs: 101, pngs: 1, memoryBytes: { before, after, peak } }) + '\n')
JS
