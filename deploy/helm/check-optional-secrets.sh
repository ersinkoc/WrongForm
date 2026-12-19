#!/bin/sh
set -eu
directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
kubeconfig=${1:?Supply the rehearsal kubeconfig}
state=$(mktemp -d)
trap 'rm -rf -- "$state"' EXIT

helm template wrongform-optional-secret-fixture "$directory/wrongform" \
  --namespace default --set api.browserSetup=true --set installation.requireDatabaseTls=true \
  --set metrics.enabled=true --set metrics.monitorNamespace=monitoring --set metrics.monitorPodLabels.app=fixture \
  --set renderer.enabled=true --set renderer.tls.enabled=true \
  --show-only templates/application.yaml --show-only templates/renderer.yaml > "$state/workloads.yaml"
kubectl --kubeconfig "$kubeconfig" --namespace default --request-timeout=15s create --dry-run=server \
  --filename "$state/workloads.yaml" --output json > "$state/admitted.json"
jq -s -e '
  {items: [ .[] | if .kind == "List" then .items[] else . end
    | select(.kind == "Deployment")
    | . as $deployment
    | range($deployment.spec.replicas)
    | {metadata: {name: ($deployment.metadata.name + "-" + tostring),
      labels: $deployment.spec.template.metadata.labels}, spec: $deployment.spec.template.spec}
  ]}
' "$state/admitted.json" > "$state/pod-templates.json"
node "$directory/check-rollout-secrets.mjs" wrongform-installation true true optional < "$state/pod-templates.json" > "$state/verified.json"
jq -ec '
  {method: "server-dry-run", features: {browserSetup: true, privateMetrics: true, databaseTls: true, rendererTls: true},
    workloads: (group_by(.role) | map({key: .[0].role, value: length}) | from_entries)}
' "$state/verified.json"
printf '%s\n' 'Optional Helm Secret projections passed Kubernetes dry-run admission and scope checks.' >&2
