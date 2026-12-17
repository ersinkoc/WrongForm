#!/usr/bin/env bash
set -euo pipefail

package_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
pack_dir="$(mktemp -d)"
trap 'rm -rf -- "$pack_dir"' EXIT
cd "$package_dir"

pnpm exec turbo run build --filter=n8n-nodes-wrongform
pnpm pack --pack-destination "$pack_dir"
archives=("$pack_dir"/*.tgz)
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$pack_dir/fixture.key" -out "$pack_dir/fixture.crt" >/dev/null 2>&1
chmod 644 "$pack_dir/fixture.key"
docker run --rm --network none --cpus=1 --memory=768m \
  --env N8N_DIAGNOSTICS_ENABLED=false --env N8N_VERSION_NOTIFICATIONS_ENABLED=false \
  --env NODE_EXTRA_CA_CERTS=/fixture/fixture.crt \
  --mount "type=bind,src=$pack_dir/fixture.key,dst=/fixture/fixture.key,readonly" \
  --mount "type=bind,src=$pack_dir/fixture.crt,dst=/fixture/fixture.crt,readonly" \
  --mount "type=bind,src=${archives[0]},dst=/fixture/node.tgz,readonly" \
  --mount "type=bind,src=$package_dir/test/container-smoke.mjs,dst=/fixture/container-smoke.mjs,readonly" \
  --entrypoint node docker.n8n.io/n8nio/n8n:2.50.15 /fixture/container-smoke.mjs
