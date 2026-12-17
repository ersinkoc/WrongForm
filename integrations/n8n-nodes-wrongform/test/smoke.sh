#!/usr/bin/env bash
set -euo pipefail

package_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
pack_dir="$(mktemp -d)"
trap 'rm -rf -- "$pack_dir"' EXIT
cd "$package_dir"

pnpm exec turbo run build --filter=n8n-nodes-wrongform
pnpm pack --pack-destination "$pack_dir"
archives=("$pack_dir"/*.tgz)
docker run --rm --network none --cpus=1 --memory=768m \
  --env N8N_DIAGNOSTICS_ENABLED=false --env N8N_VERSION_NOTIFICATIONS_ENABLED=false \
  --mount "type=bind,src=${archives[0]},dst=/fixture/node.tgz,readonly" \
  --mount "type=bind,src=$package_dir/test/container-smoke.mjs,dst=/fixture/container-smoke.mjs,readonly" \
  --entrypoint node docker.n8n.io/n8nio/n8n:2.50.15 /fixture/container-smoke.mjs
