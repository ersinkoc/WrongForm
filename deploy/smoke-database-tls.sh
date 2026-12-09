#!/bin/sh
set -eu
cd -- "$(dirname -- "$0")/.."
state=$(mktemp -d)
fixture="wrongform-database-tls-$(date +%s)-$$"
cleanup() {
  docker rm -fv "$fixture" >/dev/null 2>&1 || true
  rm -rf -- "$state"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

mkdir "$state/server"
(umask 077
 for name in trusted unrelated; do
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj "/CN=WrongForm $name fixture CA" \
     -keyout "$state/$name.key" -out "$state/server/$name.crt" -days 1 2>/dev/null
 done
 openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj '/CN=localhost' \
   -keyout "$state/server/postgres.key" -out "$state/postgres.csr" 2>/dev/null
 printf '%s\n' 'subjectAltName=DNS:localhost' 'extendedKeyUsage=serverAuth' > "$state/postgres.extensions"
 openssl x509 -req -in "$state/postgres.csr" -CA "$state/server/trusted.crt" -CAkey "$state/trusted.key" -CAcreateserial \
   -extfile "$state/postgres.extensions" -out "$state/server/postgres.crt" -days 1 2>/dev/null)

docker run -d --name "$fixture" -p 127.0.0.1::5432 -v "$state/server:/fixture:ro" \
  -e POSTGRES_PASSWORD=wrongform-tls-fixture --entrypoint /bin/sh postgres:19-alpine -ec '
    install -o postgres -g postgres -m 0600 /fixture/postgres.key /tmp/wrongform-postgres.key
    install -o postgres -g postgres -m 0644 /fixture/postgres.crt /tmp/wrongform-postgres.crt
    exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/wrongform-postgres.crt -c ssl_key_file=/tmp/wrongform-postgres.key
  ' >/dev/null
for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  if docker exec "$fixture" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$fixture" pg_isready -h 127.0.0.1 -U postgres >/dev/null
endpoint=$(docker port "$fixture" 5432/tcp)
port=${endpoint##*:}
export WRONGFORM_TEST_TLS_DATABASE="postgres://postgres:wrongform-tls-fixture@localhost:$port/postgres?sslmode=verify-full&sslrootcert=$state/server/trusted.crt"
export WRONGFORM_TEST_TLS_WRONG_CA="$state/server/unrelated.crt" WRONGFORM_DATABASE_TLS_REQUIRED=true
pnpm exec turbo run build --filter=@wrongform/cli
(umask 077
 printf '%s\n' "$WRONGFORM_TEST_TLS_DATABASE" > "$state/installation-url"
 printf '%s\n' "${WRONGFORM_TEST_TLS_DATABASE%%[?]*}" > "$state/cleartext-url")
if node tooling/wrongform-cli/dist/cli.js migrate --database-url-file "$state/cleartext-url" >"$state/invalid" 2>&1; then
  printf '%s\n' 'The migration CLI unexpectedly accepted a URL without verified TLS.' >&2
  exit 1
fi
node tooling/wrongform-cli/dist/cli.js migrate --database-url-file "$state/installation-url" >/dev/null
pnpm exec vitest run --project node packages/postgres/src/database-transport.integration.test.ts

docker exec -e PGSSLMODE=verify-full -e PGGSSENCMODE=disable -e PGPASSWORD=wrongform-tls-fixture \
  -e PGSSLROOTCERT=/fixture/trusted.crt "$fixture" pg_dump -h localhost -U postgres --schema-only postgres >/dev/null
if docker exec -e PGSSLMODE=verify-full -e PGGSSENCMODE=disable -e PGPASSWORD=wrongform-tls-fixture \
  -e PGSSLROOTCERT=/fixture/unrelated.crt "$fixture" pg_dump -h localhost -U postgres --schema-only postgres >"$state/dump" 2>&1; then
  printf '%s\n' 'pg_dump unexpectedly accepted an unrelated CA.' >&2
  exit 1
fi
grep -q 'certificate verify failed' "$state/dump"
printf '%s\n' 'Verified database pools, jobs, notifications and pg_dump with PostgreSQL TLS.'
