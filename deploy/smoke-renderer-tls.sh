#!/bin/sh
set -eu
directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
project="wrongform-renderer-tls-$(date +%s)-$$"
state=$(mktemp -d)
export WRONGFORM_PORT=0 WRONGFORM_RENDERER_TOKEN_PATH="$state/token"
export WRONGFORM_RENDERER_TLS_CA_PATH="$state/trusted.crt"
export WRONGFORM_RENDERER_TLS_CERT_PATH="$state/renderer.crt"
export WRONGFORM_RENDERER_TLS_KEY_PATH="$state/renderer.key"

compose() {
  if [ -f "$state/sandbox.json" ]; then set -- -f "$state/sandbox.json" "$@"; fi
  docker compose -f "$directory/docker-compose.yml" -f "$directory/docker-compose.pdf.yml" \
    -f "$directory/docker-compose.pdf-tls.yml" -p "$project" --profile pdf "$@"
}
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then compose logs --no-color app renderer >&2 || true; fi
  compose down -v --remove-orphans >&2 || true
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
if [ -n "${WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE:-}" ]; then
  node -e '
    const profile = require("node:fs").realpathSync(process.argv[1])
    process.stdout.write(JSON.stringify({ services: { renderer: { security_opt: ["seccomp=" + profile] } } }))
  ' "$WRONGFORM_RENDERER_SMOKE_SECCOMP_PROFILE" >"$state/sandbox.json"
fi

(umask 077
 node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64url"))' >"$WRONGFORM_RENDERER_TOKEN_PATH"
 for name in trusted unrelated; do
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj "/CN=WrongForm renderer $name fixture CA" \
     -keyout "$state/$name.key" -out "$state/$name.crt" -days 1 2>/dev/null
 done
 openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj '/CN=renderer' \
   -keyout "$WRONGFORM_RENDERER_TLS_KEY_PATH" -out "$state/renderer.csr" 2>/dev/null
 printf '%s\n' 'subjectAltName=DNS:renderer' 'extendedKeyUsage=serverAuth' > "$state/renderer.extensions"
 openssl x509 -req -in "$state/renderer.csr" -CA "$WRONGFORM_RENDERER_TLS_CA_PATH" -CAkey "$state/trusted.key" -CAcreateserial \
   -extfile "$state/renderer.extensions" -out "$WRONGFORM_RENDERER_TLS_CERT_PATH" -days 1 2>/dev/null)
# Docker secret files used by the non-root containers. The fixture directory is owner-only.
chmod 644 "$WRONGFORM_RENDERER_TOKEN_PATH" "$WRONGFORM_RENDERER_TLS_CA_PATH" \
  "$WRONGFORM_RENDERER_TLS_CERT_PATH" "$WRONGFORM_RENDERER_TLS_KEY_PATH"

compose up -d --no-build --wait --wait-timeout 90 app renderer
renderer=$(compose ps -q renderer)
docker inspect --format '{{json .HostConfig}}' "$renderer" | node -e '
  const host = JSON.parse(require("node:fs").readFileSync(0))
  if (Object.keys(host.PortBindings ?? {}).length || !host.ReadonlyRootfs || !host.CapDrop?.includes("ALL") ||
    host.CapAdd?.length || host.Privileged || !host.SecurityOpt?.includes("no-new-privileges:true")) {
    throw new Error("Renderer container isolation is missing")
  }
'
test "$(docker network inspect --format '{{.Internal}}' "${project}_renderer")" = true
compose exec -T app sh -c 'cat > /tmp/renderer-fixture-unrelated.crt' < "$state/unrelated.crt"
kernel=$(compose exec -T app find node_modules -path '*/@wrongform/kernel/dist/index.js' -print -quit)
test -n "$kernel"
compose exec -T app node --input-type=module - "$kernel" <<'JS'
import assert from 'node:assert/strict'
import { lookup } from 'node:dns/promises'
import { pathToFileURL } from 'node:url'

const { createPdfRendererTransport, loadWrongformConfig } = await import(pathToFileURL(process.argv[2]).href)
const { pdfRenderer } = await loadWrongformConfig({ directory: process.cwd(), file: '/var/lib/wrongform/config.json' })
assert.equal(pdfRenderer.origin, 'https://renderer:3000')
const worker = createPdfRendererTransport(pdfRenderer)
const input = {
  html: '<!doctype html><meta charset="utf-8"><h1>WrongForm TLS PDF fixture</h1>',
  assets: {}, paper: 'A4', orientation: 'portrait',
  marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
}
const pdf = await worker.render(input)
assert.equal(Buffer.from(pdf.subarray(0, 5)).toString(), '%PDF-')
const [page] = await worker.rasterize(pdf, { pages: [1], dpi: 72 })
assert.equal(page.page, 1)
assert.equal(Buffer.from(page.png.subarray(0, 8)).toString('hex'), '89504e470d0a1a0a')

const unrelated = createPdfRendererTransport({ ...pdfRenderer, caFile: '/tmp/renderer-fixture-unrelated.crt' })
await assert.rejects(unrelated.render(input), { code: 'network.request_failed' })
const addresses = await lookup('renderer', { all: true })
const wrongName = createPdfRendererTransport({ ...pdfRenderer, origin: 'https://wrong-renderer.example.test:3000' },
  { lookup: async () => addresses })
await assert.rejects(wrongName.render(input), { code: 'network.request_failed' })
const wrongToken = createPdfRendererTransport({ ...pdfRenderer, token: 'renderer-fixture-unauthorized-token' })
await assert.rejects(wrongToken.render(input), { code: 'plugin.unavailable' })
await assert.rejects(fetch('http://renderer:3000/healthz', { signal: AbortSignal.timeout(3000) }))
process.stdout.write('Verified renderer PDF and PNG over scoped HTTPS, with CA, hostname, bearer and cleartext rejection.\n')
JS
