#!/usr/bin/env bash
# Backs up a seeded installation, restores it under another project and compares both.
set -euo pipefail

: "${WRONGFORM_IMAGE:?Set WRONGFORM_IMAGE to an existing application image}"
directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
prefix="wrongform-backup-smoke-$$"
state=$(mktemp -d)
export WRONGFORM_PORT=0
compose() { local project=$1; shift; docker compose -p "$prefix-$project" -f "$directory/docker-compose.yml" "$@"; }
cleanup() {
  local status=$?
  for project in source target; do
    if (( status )); then compose "$project" logs --no-color >&2 || true; fi
    # Set WRONGFORM_SMOKE_KEEP to inspect the volumes afterwards.
    if [[ -n "${WRONGFORM_SMOKE_KEEP:-}" ]]; then compose "$project" down >&2 || true
    else compose "$project" down -v >&2 || true; fi
  done
  rm -rf -- "$state"
}
trap cleanup EXIT

file=wrongform-files/t/tnt_smoke/2026/01/fil_00000000000000000000000000
fingerprint() {
  local project=$1
  compose "$project" exec -T postgres psql -U wrongform -d wrongform -At --set ON_ERROR_STOP=1 <<'SQL'
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(r::text, %L ORDER BY r::text), %L)) FROM %I.%I r',
  schemaname || '.' || tablename, ',', '', schemaname, tablename)
FROM pg_tables WHERE schemaname = 'core' OR schemaname LIKE 'plugin\_%' ORDER BY schemaname, tablename
\gexec
SQL
  compose "$project" exec -T postgres psql -U wrongform -d wrongform -Atc \
    "SELECT rolname, rolsuper, rolbypassrls, rolcanlogin, rolpassword FROM pg_authid WHERE rolname LIKE 'wrongform%' ORDER BY 1"
  compose "$project" run --rm --no-deps -T --entrypoint sh app -c \
    "cd /var/lib && sha256sum wrongform/master-key $file && stat -c '%a %u %n' wrongform/master-key $file"
}

compose source up -d --no-build --wait
printf 'smoke-backup-%s-password' "$RANDOM$RANDOM" | compose source exec -T app wrongform create-platform-admin \
  --database-url-file /var/lib/wrongform/installation-url --email backup@example.test --name 'Backup Smoke' > /dev/null
compose source exec -T app wrongform seed-demo --database-url-file /var/lib/wrongform/installation-url > /dev/null
compose source exec -T app sh -c "umask 077; mkdir -p \"\$(dirname /var/lib/$file)\"; head -c 300000 /dev/urandom > /var/lib/$file"

COMPOSE_PROJECT_NAME="$prefix-source" "$directory/backup.sh" "$state/backup"
[[ "$(stat -c '%a' "$state/backup")" == 700 && "$(stat -c '%a' "$state/backup/settings.tar")" == 600 ]]
if COMPOSE_PROJECT_NAME="$prefix-source" "$directory/restore.sh" "$state/backup" 2> "$state/refused"; then
  printf 'Restore replaced an installation that has data.\n' >&2
  exit 1
fi
grep -q 'already has data' "$state/refused"

# Stop the source so background jobs cannot change the rows under comparison.
compose source stop app >&2
rm -rf -- "$state/backup"
COMPOSE_PROJECT_NAME="$prefix-source" "$directory/backup.sh" "$state/backup"
fingerprint source > "$state/source"
cp -r "$state/backup" "$state/damaged"
printf x >> "$state/damaged/files.tar"
if COMPOSE_PROJECT_NAME="$prefix-target" "$directory/restore.sh" "$state/damaged" 2> /dev/null; then
  printf 'Restore accepted a damaged backup.\n' >&2
  exit 1
fi
COMPOSE_PROJECT_NAME="$prefix-target" "$directory/restore.sh" "$state/backup"
fingerprint target > "$state/target"
grep -Eq '^core\.forms\|[1-9]' "$state/source"
diff -u "$state/source" "$state/target"
compose target up -d --no-build --wait
printf 'The restored installation matches its source and starts.\n'
