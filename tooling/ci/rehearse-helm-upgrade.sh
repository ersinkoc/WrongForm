#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || $3 != /* ]]; then
  printf 'Usage: %s PREVIOUS_DIGEST CANDIDATE_DIGEST /absolute/output-directory\n' "$0" >&2
  exit 2
fi

previous=$1
candidate=$2
output=$3
revision=$(git rev-parse HEAD)
digest_pattern='^[a-z0-9][a-z0-9._:/-]*@sha256:[0-9a-f]{64}$'
if [[ ! "$previous" =~ $digest_pattern || ! "$candidate" =~ $digest_pattern ||
      ${previous##*@} == "${candidate##*@}" ]]; then
  printf 'Provide two different registry image digests.\n' >&2
  exit 2
fi

for image in "$previous" "$candidate"; do
  docker pull --platform linux/amd64 "$image" >&2
done
if [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' -- "$candidate") != "$revision" ]]; then
  printf 'The candidate image revision does not match %s.\n' "$revision" >&2
  exit 1
fi
docker pull --platform linux/amd64 postgres:19-alpine >&2

mkdir -- "$output"
state=$(mktemp -d)
cluster="wrongform-upgrade-${state##*.}"
cluster=${cluster,,}
cleanup() {
  local status=$?
  if ! kind delete cluster --name "$cluster"; then
    status=1
  fi
  rm -r -- "$state"
  exit "$status"
}
trap cleanup EXIT

kind create cluster --name "$cluster" --kubeconfig "$state/kubeconfig" --wait 120s >&2
sh deploy/helm/check-upgrade.sh "$cluster" "$previous" "$candidate" > "$state/helm-upgrade.json"
mv -- "$state/helm-upgrade.json" "$output/helm-upgrade.json"
node tooling/release/helm-upgrade-evidence.ts "$output/helm-upgrade.json" \
  "$previous" "$candidate" "$revision" | tee "$output/verification.json"
