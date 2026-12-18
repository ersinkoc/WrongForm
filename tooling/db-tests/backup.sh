#!/usr/bin/env bash
set -euo pipefail

postgres=$(docker compose -f docker-compose.dev.yml ps -q postgres)
if [[ -z "$postgres" ]]; then
  printf 'Start the development PostgreSQL service before running backup tests.\n' >&2
  exit 1
fi

export WRONGFORM_BACKUP_TEST_IMAGE
WRONGFORM_BACKUP_TEST_IMAGE=$(docker inspect --format '{{.Image}}' "$postgres")
workspace=$(mktemp -d)
trap 'rm -rf -- "$workspace"' EXIT

mkdir "$workspace/bin" "$workspace/files"
export TMPDIR="$workspace/files"
cat > "$workspace/bin/pg_dump" <<'CLIENT'
#!/usr/bin/env bash
set -euo pipefail

exec docker run --rm --pull=never --network host --user "$(id -u):$(id -g)" \
  --mount "type=bind,source=$TMPDIR,target=$TMPDIR" \
  --env PGHOST --env PGPORT --env PGUSER --env PGPASSWORD --env PGDATABASE --env PGSSLMODE --env PGAPPNAME \
  --entrypoint "${0##*/}" "$WRONGFORM_BACKUP_TEST_IMAGE" "$@"
CLIENT
chmod +x "$workspace/bin/pg_dump"
ln -s pg_dump "$workspace/bin/pg_restore"

PATH="$workspace/bin:$PATH" WRONGFORM_DATABASE_TESTS=1 WRONGFORM_PGDUMP_TESTS=1 \
  pnpm exec vitest run --project node --maxWorkers=1 \
    packages/postgres/src/backup-create.integration.test.ts packages/postgres/src/backup-restore.integration.test.ts
