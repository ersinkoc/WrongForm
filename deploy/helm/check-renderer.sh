#!/bin/sh
set -eu

if [ "$#" -ne 2 ]; then
  echo 'Usage: sh deploy/helm/check-renderer.sh KIND_CLUSTER RENDERER_IMAGE' >&2
  exit 2
fi

cluster=$1
renderer=$2
root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
. "$root/renderer-startup-logs.sh"
. "$root/renderer-seccomp.sh"
namespace="wrongform-renderer-check-$(date +%s)-$$"
umask 077
state=$(mktemp -d)
created=false
image=

kube() {
  kubectl --kubeconfig "$state/kubeconfig" --namespace "$namespace" "$@"
}

cleanup() {
  status=$?
  trap - EXIT
  if [ "$created" = true ] && ! kubectl --kubeconfig "$state/kubeconfig" delete namespace "$namespace" --timeout=90s >&2; then
    status=1
  fi
  if [ -n "$image" ]; then docker image rm -- "$image" >&2 || true; fi
  rm -rf -- "$state"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

renderer_id=$(docker image inspect --format '{{json .}}' -- "$renderer" | jq -er '
  if (.Config.Labels["io.wrongform.component"] == "renderer" and
      .Config.Entrypoint == ["docker-entrypoint.sh"] and .Config.Cmd == ["node", "dist/main.js"])
  then .Id | strings | select(length > 0)
  else error("Use a production WrongForm renderer image with its bundled startup command.") end
')
kind get kubeconfig --name "$cluster" > "$state/kubeconfig"
image="wrongform-renderer-check:$namespace"
docker image tag "$renderer_id" "$image"
kind load docker-image --name "$cluster" "$image" >&2

kube create namespace "$namespace" >&2
created=true
kube label namespace "$namespace" pod-security.kubernetes.io/enforce=restricted >&2
openssl rand -hex 32 | tr -d '\n' > "$state/token"
test "$(wc -c < "$state/token")" -eq 64
kube create secret generic wrongform-renderer --from-file=token="$state/token" >&2
set --
if [ "$renderer_seccomp_profile" = true ]; then
  install_renderer_seccomp_profile "$cluster"
  set -- --set-string renderer.seccompLocalhostProfile=profiles/wrongform-renderer.json
fi
helm template wrongform "$root/wrongform" --namespace "$namespace" --show-only templates/renderer.yaml \
  --set renderer.enabled=true --set imagePullPolicy=Never --set-string "renderer.image=$image" "$@" > "$state/renderer.yaml"
kube apply -f "$state/renderer.yaml" >&2
if ! kube rollout status deployment/wrongform-renderer --timeout=75s >&2; then
  report_renderer_startup_logs
  exit 1
fi
printf '%s\n' 'The Helm renderer passed its sandboxed PDF and PNG startup checks.'
