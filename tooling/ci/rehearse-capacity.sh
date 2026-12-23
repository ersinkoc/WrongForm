#!/usr/bin/env bash
set -euo pipefail

mode=${1:-}
output=${2:-}
if [[ $# != 2 || "$output" != /* || ( "$mode" != smoke && "$mode" != regression && "$mode" != full ) ]]; then
  printf 'Usage: %s smoke|regression|full /absolute/output-directory\n' "$0" >&2
  exit 2
fi

workspace=$(git rev-parse --show-toplevel)
output=$(realpath -m -- "$output")
if [[ "$output" == "$workspace" || "$output" == "$workspace/"* ]]; then
  printf 'Put the capacity reports outside the candidate worktree.\n' >&2
  exit 2
fi
candidate=$(git rev-parse HEAD)
if [[ -n $(git status --porcelain=v1 --untracked-files=normal) ]]; then
  printf 'Check out the capacity candidate in a clean worktree.\n' >&2
  exit 1
fi
mkdir -- "$output"

volume=$(docker volume create)
container=''
cleanup() {
  local failed=0
  if [[ -n "$container" ]]; then
    if docker rm -f "$container" >/dev/null; then
      container=''
    else
      printf 'Could not remove capacity container %s.\n' "$container" >&2
      failed=1
    fi
  fi
  if [[ -n "$volume" ]]; then
    if docker volume rm "$volume" >/dev/null; then
      volume=''
    else
      printf 'Could not remove capacity volume %s.\n' "$volume" >&2
      failed=1
    fi
  fi
  return "$failed"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

container=$(docker create --publish 127.0.0.1::5432 \
  --mount "type=volume,source=$volume,target=/var/lib/postgresql" \
  --env POSTGRES_USER=wrongform --env POSTGRES_DB=wrongform --env POSTGRES_PASSWORD=wrongform \
  --health-cmd 'pg_isready -h 127.0.0.1 -U wrongform -d wrongform' \
  --health-interval 2s --health-timeout 3s --health-retries 30 postgres:19-alpine)
docker start "$container" >/dev/null

ready=false
for (( attempt=0; attempt<60; attempt++ )); do
  if [[ $(docker inspect --format '{{.State.Health.Status}}' "$container") == healthy ]]; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  printf 'The disposable PostgreSQL instance did not become ready.\n' >&2
  exit 1
fi

binding=$(docker port "$container" 5432/tcp)
if [[ ! "$binding" =~ ^127\.0\.0\.1:[0-9]+$ ]]; then
  printf 'Expected a loopback port for the capacity database.\n' >&2
  exit 1
fi
raw="$output/wrongform-capacity.json"
status=0
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_INSTALL_CAPACITY="$mode" WRONGFORM_CAPACITY_REPORT="$raw" \
  WRONGFORM_CAPACITY_DATABASE_PORT="${binding##*:}" WRONGFORM_CAPACITY_DATABASE_CONTAINER="$container" \
  pnpm exec vitest run --project node --maxWorkers=1 \
    packages/postgres/src/submission-inbox.integration.test.ts -t 'shared installation capacity' || status=$?

cleanup_status=0
cleanup || cleanup_status=$?
trap - EXIT
if (( cleanup_status != 0 )); then exit "$cleanup_status"; fi

if [[ -f "$raw" ]]; then
  node --input-type=module - "$mode" "$candidate" "$raw" "$output/verification.json" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs'
import { inspectCapacityEvidence, recordedFullCapacity } from './tooling/release/capacity-evidence.ts'

const [, , mode, candidate, raw, output] = process.argv
const result = inspectCapacityEvidence(JSON.parse(readFileSync(raw, 'utf8')), candidate, recordedFullCapacity())
const report = JSON.stringify(result, null, 2) + '\n'
writeFileSync(output, report)
process.stdout.write(report)
if (result.state !== (mode === 'smoke' ? 'partial' : 'passed')) process.exitCode = 1
NODE
else
  printf 'The capacity test did not produce its report.\n' >&2
  exit 1
fi
exit "$status"
