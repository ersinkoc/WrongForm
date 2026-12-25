#!/bin/sh
# Starts the application image as one container next to a PostgreSQL server, the way NineDeploy runs it.
set -eu

image=${1:-${WRONGFORM_IMAGE:-wrongform:local}}
postgres=${WRONGFORM_CONTAINER_SMOKE_POSTGRES:-postgres:18-alpine}
name="wrongform-container-smoke-$(date +%s)-$$"
state=$(mktemp -d)

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker logs "$name-app" >&2 2>/dev/null || true
    cat "$state/refusal" >&2 2>/dev/null || true
  fi
  docker rm -f "$name-app" "$name-postgres" >/dev/null 2>&1 || true
  docker volume rm "$name-data" "$name-other" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

run() {
  docker run --network "$name" -e "DATABASE_URL=postgres://nine:smoke@$name-postgres:5432/app" \
    -e WRONGFORM_PUBLIC_URL=https://forms.example.test "$@"
}

refuses() {
  expected=$1
  shift
  if run --rm "$@" "$image" >"$state/refusal" 2>&1; then
    printf 'The container started without %s\n' "$expected" >&2
    return 1
  fi
  grep -q "($expected)" "$state/refusal"
}

start() {
  run -d --name "$name-app" -v "$name-data:/var/lib/wrongform" -p 127.0.0.1::3000 "$image" >/dev/null
  app="http://$(docker port "$name-app" 3000/tcp)"
  attempt=0
  until curl --fail --silent --max-time 3 --output /dev/null "$app/readyz"; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 60 ] || [ "$(docker inspect --format '{{.State.Running}}' "$name-app")" != true ]; then
      printf 'The container did not become ready\n' >&2
      return 1
    fi
    sleep 1
  done
}

docker network create "$name" >/dev/null
docker run -d --name "$name-postgres" --network "$name" \
  -e POSTGRES_USER=nine -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=app "$postgres" >/dev/null
attempt=0
until docker exec "$name-postgres" pg_isready -q -h 127.0.0.1 -U nine -d app; do
  attempt=$((attempt + 1))
  [ "$attempt" -lt 60 ]
  sleep 1
done

refuses config.volume_missing
start
docker exec "$name-app" sh -c 'cd /var/lib/wrongform && sha256sum master-key setup-key' >"$state/keys"
# The serving process does not keep the installation credentials in its environment.
docker exec "$name-app" node -e '
  const variables = require("node:fs").readFileSync("/proc/1/environ", "utf8").split("\0")
  if (process.getuid() === 0 || variables.some(variable => variable.startsWith("DATABASE_URL="))) process.exitCode = 1
'
curl --fail --silent --show-error --header 'Accept: text/html' "$app/admin/" | grep -q 'id="root"'

# A new deployment replaces the container and keeps the volume.
docker stop --time 20 "$name-app" >/dev/null
test "$(docker inspect --format '{{.State.ExitCode}}' "$name-app")" = 0
docker rm "$name-app" >/dev/null
start
docker exec "$name-app" sh -c 'cd /var/lib/wrongform && sha256sum master-key setup-key' | cmp - "$state/keys"

refuses config.master_key_missing -v "$name-other:/var/lib/wrongform"
printf 'Single container installation passed\n'
