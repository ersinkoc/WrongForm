#!/usr/bin/env bash
# Restores a backup made by backup.sh into a Compose project that has no data yet.
set -euo pipefail

if [[ $# != 1 || ! -d "$1" ]]; then
  printf 'Usage: %s BACKUP_DIRECTORY\nSet COMPOSE_PROJECT_NAME to restore under another project name.\n' "$0" >&2
  exit 2
fi
input=$(CDPATH='' cd -- "$1" && pwd)
directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
compose() { docker compose -f "$directory/docker-compose.yml" "$@"; }

(cd "$input" && sha256sum --check --strict --quiet SHA256SUMS)
for file in roles.sql database.dump settings.tar files.tar; do
  grep -Eq "^[0-9a-f]{64}  $file\$" "$input/SHA256SUMS" || { printf 'The backup does not cover %s.\n' "$file" >&2; exit 1; }
done

project=$(compose config | sed -n 's/^name: //p')
volumes=$(docker volume ls -q --filter "label=com.docker.compose.project=$project")
if [[ -z "$project" || -n "$volumes" ]]; then
  printf 'Project %s already has data. Restore on a new server or set COMPOSE_PROJECT_NAME to an unused name.\n' "$project" >&2
  exit 1
fi

# Fetch the published images first. A plain run would build a missing image from source.
compose up --no-start --no-build --quiet-pull
compose run --rm --no-deps -T --entrypoint tar credentials -C /var/lib -xf - < "$input/settings.tar"
compose run --rm --no-deps -T --entrypoint tar app -C /var/lib -xf - < "$input/files.tar"
compose up -d --no-build --wait postgres
# The new database cluster already has the installation role.
sed '/^CREATE ROLE wrongform;$/d' "$input/roles.sql" |
  compose exec -T postgres psql --username wrongform --dbname wrongform --quiet --set ON_ERROR_STOP=1 > /dev/null
compose exec -T postgres pg_restore --username wrongform --dbname wrongform --exit-on-error --single-transaction \
  < "$input/database.dump"
printf 'Restored project %s. Start it with the Compose command you use for this installation.\n' "$project"
