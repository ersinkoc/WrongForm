#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
pnpm exec turbo run build --filter=@wrongform/kernel

project="wrongform-replica-fixture-$$"
primary="$project-primary"
standby="$project-standby"
cleanup() {
  docker rm -fv "$standby" "$primary" >/dev/null 2>&1 || true
  docker network rm "$project" >/dev/null 2>&1 || true
}
wait_postgres() {
  for attempt in {1..30}; do
    if docker exec "$1" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then return; fi
    sleep 1
  done
  docker logs "$1" >&2
  return 1
}

docker network create "$project" >/dev/null
trap cleanup EXIT
docker run -d --name "$primary" --network "$project" -p 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD=wrongform-replica-fixture postgres:19-alpine >/dev/null
wait_postgres "$primary"
docker exec -u postgres "$primary" sh -ec 'printf "host replication postgres all scram-sha-256\n" >> "$PGDATA/pg_hba.conf"'
docker exec -i "$primary" psql -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
SELECT pg_reload_conf();
CREATE ROLE wrongform_app LOGIN NOINHERIT PASSWORD 'wrongform-replica-fixture';
CREATE TABLE public.replica_fixture (tenant_id text NOT NULL, label text NOT NULL);
ALTER TABLE public.replica_fixture ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_scope ON public.replica_fixture USING (tenant_id = current_setting('app.tenant_id', true));
GRANT SELECT ON public.replica_fixture TO wrongform_app;
SQL

docker run -d --name "$standby" --network "$project" -p 127.0.0.1::5432 --user postgres \
  -e PGDATA=/tmp/replica-data -e FIXTURE_PRIMARY="$primary" --entrypoint sh postgres:19-alpine -ec '
pg_basebackup -R -X stream -D "$PGDATA" -d "host=$FIXTURE_PRIMARY user=postgres password=wrongform-replica-fixture"
exec postgres -D "$PGDATA"
' >/dev/null
wait_postgres "$standby"

primary_address=$(docker port "$primary" 5432/tcp)
standby_address=$(docker port "$standby" 5432/tcp)
WRONGFORM_PHYSICAL_REPLICA_TEST=1 \
  WRONGFORM_TEST_REPLICA_PRIMARY="postgres://postgres:wrongform-replica-fixture@$primary_address/postgres" \
  WRONGFORM_TEST_REPLICA_STANDBY="postgres://postgres:wrongform-replica-fixture@$standby_address/postgres" \
  pnpm exec vitest run --project node --maxWorkers=1 packages/postgres/src/read-replica.integration.test.ts "$@"
