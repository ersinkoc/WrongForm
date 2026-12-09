#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
pnpm exec turbo run build --filter=@wrongform/cli --filter=@wrongform/plugin-antiabuse --filter=@wrongform/plugin-storage-local

fixture="wrongform-database-target-fixture-$$"
docker run -d --name "$fixture" -p 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD=wrongform-target-fixture postgres:19-alpine >/dev/null
trap 'docker rm -fv "$fixture" >/dev/null 2>&1 || true' EXIT
for attempt in {1..30}; do
  if docker exec "$fixture" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec -i "$fixture" psql -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
CREATE ROLE wrongform_app LOGIN NOINHERIT PASSWORD 'wrongform-target-fixture';
CREATE ROLE wrongform_platform LOGIN NOINHERIT BYPASSRLS PASSWORD 'wrongform-target-fixture';
CREATE DATABASE wrongform_primary;
CREATE DATABASE wrongform_dedicated;
CREATE DATABASE wrongform_dispatch_primary;
CREATE DATABASE wrongform_dispatch_dedicated;
CREATE DATABASE wrongform_activation_primary;
CREATE DATABASE wrongform_activation_dedicated;
SQL

address=$(docker port "$fixture" 5432/tcp)
WRONGFORM_DEDICATED_DATABASE_TEST=1 \
  WRONGFORM_TEST_PRIMARY_DATABASE="postgres://postgres:wrongform-target-fixture@$address/wrongform_primary" \
  WRONGFORM_TEST_DEDICATED_DATABASE="postgres://postgres:wrongform-target-fixture@$address/wrongform_dedicated" \
WRONGFORM_TEST_PRIMARY_EVENTS_DATABASE="postgres://postgres:wrongform-target-fixture@$address/wrongform_dispatch_primary" \
WRONGFORM_TEST_DEDICATED_EVENTS_DATABASE="postgres://postgres:wrongform-target-fixture@$address/wrongform_dispatch_dedicated" \
  WRONGFORM_TEST_PRIMARY_ACTIVATION_DATABASE="postgres://postgres:wrongform-target-fixture@$address/wrongform_activation_primary" \
  WRONGFORM_TEST_DEDICATED_ACTIVATION_DATABASE="postgres://postgres:wrongform-target-fixture@$address/wrongform_activation_dedicated" \
  pnpm exec vitest run --project node --maxWorkers=1 packages/postgres/src/dedicated-target.integration.test.ts \
    packages/postgres/src/dedicated-target-events.integration.test.ts \
    packages/postgres/src/dedicated-target-activation.integration.test.ts "$@"
