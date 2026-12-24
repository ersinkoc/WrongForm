#!/usr/bin/env bash
# Saves the database, roles, installation keys and uploaded files of a Compose installation.
set -euo pipefail

if [[ $# != 1 || -z "$1" ]]; then
  printf 'Usage: %s NEW_DIRECTORY\nSet COMPOSE_PROJECT_NAME if the installation uses another project name.\n' "$0" >&2
  exit 2
fi
output=$1
directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
compose() { docker compose -f "$directory/docker-compose.yml" "$@"; }
if [[ -e "$output" ]]; then
  printf 'Choose a new backup directory. %s already exists.\n' "$output" >&2
  exit 1
fi
if [[ -z "$(compose ps -q --status running postgres)" ]]; then
  printf 'Start the installation before backing it up. Its PostgreSQL service is not running.\n' >&2
  exit 1
fi

# The backup contains the installation keys and password hashes.
umask 077
mkdir -p -- "$(dirname -- "$output")"
staging=$(mktemp -d "$(dirname -- "$output")/.wrongform-backup.XXXXXX")
trap 'rm -rf -- "$staging"' EXIT

compose exec -T postgres pg_dumpall --username wrongform --roles-only > "$staging/roles.sql"
compose exec -T postgres pg_dump --username wrongform --dbname wrongform --format=custom \
  --exclude-table-data=core.document_preview_jobs > "$staging/database.dump"
compose run --rm --no-deps -T --entrypoint tar credentials \
  -C /var/lib -cf - wrongform wrongform-postgres > "$staging/settings.tar"

# Copy files after the database so every file the dump refers to is already stored.
# A file removed during the copy makes tar fail, so try again.
for attempt in 1 2 3; do
  if compose run --rm --no-deps -T --entrypoint tar app \
    -C /var/lib --exclude '*.partial' -cf - wrongform-files > "$staging/files.tar"; then break; fi
  if [[ $attempt == 3 ]]; then
    printf 'Could not copy the uploaded files.\n' >&2
    exit 1
  fi
done

(cd "$staging" && sha256sum roles.sql database.dump settings.tar files.tar > SHA256SUMS)
mv -T -- "$staging" "$output"
trap - EXIT
printf 'Saved the installation to %s\n' "$output"
