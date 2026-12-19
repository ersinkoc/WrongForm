#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 3 || $# -gt 4 || $3 != /* ]]; then
  printf 'Usage: %s PREVIOUS_DIGEST CANDIDATE_DIGEST /absolute/output-directory [RENDERER_DIGEST]\n' "$0" >&2
  exit 2
fi

previous=$1
candidate=$2
output=$3
renderer=${4:-}
renderer_tls=${WRONGFORM_HELM_RENDERER_TLS:-false}
revision=$(git rev-parse HEAD)
digest_pattern='^[a-z0-9][a-z0-9._:/-]*@sha256:[0-9a-f]{64}$'
if [[ ! "$previous" =~ $digest_pattern || ! "$candidate" =~ $digest_pattern ||
      ${previous##*@} == "${candidate##*@}" ]]; then
  printf 'Provide two different registry image digests.\n' >&2
  exit 2
fi

if [[ -n "$renderer" && ! "$renderer" =~ $digest_pattern ]]; then
  printf 'Provide the renderer image by registry digest.\n' >&2
  exit 2
fi
if [[ "$renderer_tls" != 'false' && ( "$renderer_tls" != 'true' || -z "$renderer" ) ]]; then
  printf 'WRONGFORM_HELM_RENDERER_TLS must be false, or true with a renderer digest.\n' >&2
  exit 2
fi
images=("$previous" "$candidate")
if [[ -n "$renderer" ]]; then images+=("$renderer"); fi
for image in "${images[@]}"; do
  docker pull --platform linux/amd64 "$image" >&2
done
if [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' -- "$candidate") != "$revision" ]]; then
  printf 'The candidate image revision does not match %s.\n' "$revision" >&2
  exit 1
fi
if [[ -n "$renderer" && $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' -- "$renderer") != "$revision" ]]; then
  printf 'The renderer image revision does not match %s.\n' "$revision" >&2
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
sh deploy/helm/check-upgrade.sh "$cluster" "${images[@]}" > "$state/helm-upgrade.json"
mv -- "$state/helm-upgrade.json" "$output/helm-upgrade.json"
verification=("$output/helm-upgrade.json" "$previous" "$candidate" "$revision")
if [[ -n "$renderer" ]]; then verification+=("$renderer"); fi
node tooling/release/helm-upgrade-evidence.ts "${verification[@]}" | tee "$output/verification.json"
