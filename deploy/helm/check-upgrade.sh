#!/bin/sh
set -eu

if [ "$#" -lt 3 ] || [ "$#" -gt 4 ]; then
  echo 'Usage: sh deploy/helm/check-upgrade.sh KIND_CLUSTER PREVIOUS_IMAGE CANDIDATE_IMAGE [RENDERER_IMAGE]' >&2
  exit 2
fi

cluster=$1
previous=$2
candidate=$3
renderer=${4:-}
renderer_tls=${WRONGFORM_HELM_RENDERER_TLS:-false}
case "$renderer_tls" in
  true) [ -n "$renderer" ] || { echo 'Renderer TLS requires a renderer image.' >&2; exit 2; } ;;
  false) ;;
  *) echo 'WRONGFORM_HELM_RENDERER_TLS must be true or false.' >&2; exit 2 ;;
esac
postgres=postgres:19-alpine
root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
. "$root/renderer-startup-logs.sh"
. "$root/renderer-seccomp.sh"
if [ "$renderer_seccomp_profile" = true ] && [ -z "$renderer" ]; then
  echo 'The renderer seccomp profile requires a renderer image.' >&2
  exit 2
fi
namespace="wrongform-upgrade-$(date +%s)-$$"
umask 077
state=$(mktemp -d)
created=false
previous_loaded=
candidate_loaded=
renderer_loaded=
pdf_enabled=false

kube() {
  kubectl --kubeconfig "$state/kubeconfig" --namespace "$namespace" "$@"
}

cleanup() {
  status=$?
  trap - EXIT
  if [ "$created" = true ]; then
    if [ "$status" -ne 0 ]; then
      kube get pods >&2 || true
      kube get events >&2 || true
    fi
    if ! kubectl --kubeconfig "$state/kubeconfig" delete namespace "$namespace" --timeout=90s >&2; then
      status=1
    fi
  fi
  for image in "$previous_loaded" "$candidate_loaded" "$renderer_loaded"; do
    if [ -n "$image" ]; then
      docker image rm -- "$image" >&2 || true
    fi
  done
  rm -rf -- "$state"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

describe_image() {
  docker image inspect --format '{{json .}}' -- "$1" | jq -e --arg image "$1" '
    {image: $image, id: .Id, repoDigests: (.RepoDigests // []),
      revision: .Config.Labels["org.opencontainers.image.revision"]} |
    if ($image | contains("@")) and (.repoDigests | index($image) == null)
    then error("Local image does not have the requested repository digest: " + $image)
    else . end
  '
}

describe_image "$previous" > "$state/previous-image.json"
describe_image "$candidate" > "$state/candidate-image.json"
previous_id=$(jq -er '.id | strings | select(length > 0)' "$state/previous-image.json")
candidate_id=$(jq -er '.id | strings | select(length > 0)' "$state/candidate-image.json")
if [ "$previous_id" = "$candidate_id" ]; then
  echo 'Provide two different WrongForm images.' >&2
  exit 2
fi
kind get kubeconfig --name "$cluster" > "$state/kubeconfig"
if [ "$renderer_seccomp_profile" = true ]; then install_renderer_seccomp_profile "$cluster"; fi
sh "$root/check-optional-secrets.sh" "$state/kubeconfig" > "$state/optional-secret-projections.json"
platform=$(kube get nodes -o json | jq -er '
  [.items[].status.nodeInfo | .operatingSystem + "/" + .architecture]
  | unique | select(length == 1) | .[0]')

# A locally tagged image is addressable by the same name after Kind imports the archive.
docker image tag "$previous_id" "wrongform-upgrade:$namespace-previous"
previous_loaded="wrongform-upgrade:$namespace-previous"
docker image tag "$candidate_id" "wrongform-upgrade:$namespace-candidate"
candidate_loaded="wrongform-upgrade:$namespace-candidate"
set -- "$previous_loaded" "$candidate_loaded" "$postgres"
if [ -n "$renderer" ]; then
  describe_image "$renderer" > "$state/renderer-image.json"
  renderer_id=$(jq -er '.id' "$state/renderer-image.json")
  renderer_loaded="wrongform-upgrade:$namespace-renderer"
  docker image tag "$renderer_id" "$renderer_loaded"
  set -- "$@" "$renderer_loaded"
  pdf_enabled=true
fi
docker image save --platform "$platform" --output "$state/images.tar" -- "$@"
tar -xOf "$state/images.tar" -- manifest.json > "$state/image-manifest.json"
image_configuration_digest() (
  config=$(jq -er --arg image "$1" '
    [.[] | select(.RepoTags | index($image)) | .Config] |
    select(length == 1) | .[0] |
    select(test("^(blobs/sha256/[0-9a-f]{64}|[0-9a-f]{64}\\.json)$"))
  ' "$state/image-manifest.json")
  digest=${config##*/}
  digest=${digest%.json}
  tar -xOf "$state/images.tar" -- "$config" > "$state/image-config.json"
  printf '%s  %s\n' "$digest" "$state/image-config.json" | sha256sum --strict --check --status -
  printf 'sha256:%s\n' "$digest"
)
candidate_configuration_digest=$(image_configuration_digest "$candidate_loaded")
if [ "$pdf_enabled" = true ]; then
  renderer_configuration_digest=$(image_configuration_digest "$renderer_loaded")
fi
kind load image-archive --name "$cluster" "$state/images.tar" >&2
rm -- "$state/images.tar"

kube create namespace "$namespace" >&2
created=true
openssl rand -hex 32 | tr -d '\n' > "$state/password"
test "$(wc -c < "$state/password")" -eq 64
kube create secret generic postgres-password --from-file=password="$state/password" >&2
kube apply -f - >&2 <<'YAML'
apiVersion: v1
kind: Service
metadata:
  name: postgres
spec:
  selector: { app: postgres }
  ports: [{ port: 5432 }]
---
apiVersion: v1
kind: Pod
metadata:
  name: postgres
  labels: { app: postgres }
spec:
  automountServiceAccountToken: false
  containers:
    - name: postgres
      image: postgres:19-alpine
      imagePullPolicy: Never
      env:
        - { name: POSTGRES_DB, value: wrongform }
        - { name: POSTGRES_USER, value: wrongform }
        - name: POSTGRES_PASSWORD
          valueFrom:
            secretKeyRef: { name: postgres-password, key: password }
      readinessProbe:
        exec: { command: [pg_isready, -h, "127.0.0.1", -U, wrongform] }
        periodSeconds: 2
      volumeMounts:
        - { name: data, mountPath: /var/lib/postgresql }
  volumes:
    - { name: data, emptyDir: {} }
YAML
kube wait --for=condition=Ready pod/postgres --timeout=90s >&2

# Pass the image through JSON to preserve the reference as data.
jq -n --arg image "$previous_loaded" '{
  apiVersion: "v1", kind: "Pod", metadata: {name: "bootstrap"},
  spec: {
    automountServiceAccountToken: false, restartPolicy: "Never",
    containers: [{
      name: "bootstrap", image: $image, imagePullPolicy: "Never",
      securityContext: {runAsUser: 0},
      command: ["sh", "-ec", "node node_modules/@wrongform/cli/dist/compose.js credentials
        cp /run/postgres/password /var/lib/wrongform-postgres/password
        node node_modules/@wrongform/cli/dist/compose.js bootstrap http://wrongform-api:3000
        touch /tmp/bootstrap-ready
        sleep 120"],
      readinessProbe: {exec: {command: ["test", "-f", "/tmp/bootstrap-ready"]}, periodSeconds: 1},
      volumeMounts: [
        {name: "config", mountPath: "/var/lib/wrongform"},
        {name: "postgres", mountPath: "/var/lib/wrongform-postgres"},
        {name: "password", mountPath: "/run/postgres", readOnly: true}
      ]
    }],
    volumes: [
      {name: "config", emptyDir: {}},
      {name: "postgres", emptyDir: {}},
      {name: "password", secret: {secretName: "postgres-password"}}
    ]
  }
}' > "$state/bootstrap.json"
kube apply -f "$state/bootstrap.json" >&2
if ! kube wait --for=condition=Ready pod/bootstrap --timeout=90s >&2; then
  kube logs bootstrap >&2
  exit 1
fi
previous_runtime_id=$(kube get pod bootstrap -o jsonpath='{.status.containerStatuses[0].imageID}')
test -n "$previous_runtime_id"
for file in config.json installation-url; do
  kube exec bootstrap -- cat "/var/lib/wrongform/$file" > "$state/$file"
done
if [ "$renderer_tls" = true ]; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj '/CN=WrongForm Helm renderer fixture CA' \
    -keyout "$state/renderer-ca.key" -out "$state/renderer-ca.crt" -days 1 >&2
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -subj '/CN=renderer' \
    -keyout "$state/renderer.key" -out "$state/renderer.csr" >&2
  printf '%s\n' 'subjectAltName=DNS:renderer' 'extendedKeyUsage=serverAuth' > "$state/renderer.extensions"
  openssl x509 -req -in "$state/renderer.csr" -CA "$state/renderer-ca.crt" -CAkey "$state/renderer-ca.key" \
    -CAcreateserial -extfile "$state/renderer.extensions" -out "$state/renderer.crt" -days 1 >&2
  kube create secret generic wrongform-renderer-ca --from-file=ca.crt="$state/renderer-ca.crt" >&2
  kube create secret tls wrongform-renderer-tls --cert="$state/renderer.crt" --key="$state/renderer.key" >&2
fi
if [ "$pdf_enabled" = true ]; then
  jq '.storage.localRoot = "/var/lib/wrongform-files"' "$state/config.json" > "$state/document-config.json"
  mv -- "$state/document-config.json" "$state/config.json"
  openssl rand -hex 32 | tr -d '\n' > "$state/renderer-token"
  kube create secret generic wrongform-renderer --from-file=token="$state/renderer-token" >&2
  kube apply -f - >&2 <<'YAML'
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: document-files
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests: { storage: 1Gi }
YAML
fi
kube create secret generic wrongform-installation \
  --from-file=config.json="$state/config.json" \
  --from-file=installation-url="$state/installation-url" >&2
kube delete pod/bootstrap --wait=false >&2

rollout() {
  image=$1
  installation=$2
  set -- --set-string "image=$image" --set-string "installation.existingSecret=$installation"
  if [ "$pdf_enabled" = true ]; then
    set -- "$@" --set-string storage.existingClaim=document-files
  fi
  if [ "$pdf_enabled" = true ] && [ "$image" = "$candidate_loaded" ]; then
    set -- "$@" --set renderer.enabled=true --set-string "renderer.image=$renderer_loaded"
    if [ "$renderer_tls" = true ]; then set -- "$@" --set renderer.tls.enabled=true; fi
    if [ "$renderer_seccomp_profile" = true ]; then
      set -- "$@" --set-string renderer.seccompLocalhostProfile=profiles/wrongform-renderer.json
    fi
  else
    set -- "$@" --wait
  fi
  helm --kubeconfig "$state/kubeconfig" --namespace "$namespace" upgrade --install \
    wrongform "$root/wrongform" --set imagePullPolicy=Never "$@" --timeout 150s >&2
  kube rollout status deployment/wrongform-api --timeout=45s >&2
  kube rollout status deployment/wrongform-worker --timeout=45s >&2
}

core_migrations() {
  kube exec postgres -- psql -X -A -t --set=ON_ERROR_STOP=1 --username=wrongform --dbname=wrongform \
    --command "SELECT coalesce(json_agg(json_build_object('name', name, 'checksum', checksum) ORDER BY name), '[]'::json)
               FROM core.schema_migrations WHERE owner = 'core'"
}

pod_selector='app.kubernetes.io/instance=wrongform,app.kubernetes.io/component in (api,worker)'

verify_rollout_secrets() {
  kube get pods -l 'app.kubernetes.io/instance=wrongform,app.kubernetes.io/component in (api,worker,renderer)' -o json |
    node "$root/check-rollout-secrets.mjs" "$@"
}

describe_rollout_pods() {
  kube get pods -l "$pod_selector" -o json | jq -e --arg image "$1" --arg runtimeId "$2" '
    .items as $pods |
    if ($pods | length == 3 and
      ([.[].metadata.labels["app.kubernetes.io/component"]] | sort == ["api", "api", "worker"]) and
      all(.[];
        .metadata.deletionTimestamp == null and
        (.status.containerStatuses | length == 1 and all(.[]; .ready and .imageID == $runtimeId)) and
        (.spec.containers | length == 1 and all(.[]; .image == $image))))
    then $pods | map({name: .metadata.name, role: .metadata.labels["app.kubernetes.io/component"],
      imageId: .status.containerStatuses[0].imageID})
    else error("Unexpected rollout pods for " + $image)
    end
  '
}

docker run --rm --network none --platform "$platform" --entrypoint cat "$previous_loaded" \
  /opt/wrongform/wrongform.plugins.lock.json > "$state/previous-lock.json"
docker run --rm --network none --platform "$platform" --entrypoint cat "$candidate_loaded" \
  /opt/wrongform/wrongform.plugins.lock.json > "$state/candidate-lock.json"
node "$root/../../tooling/release/helm-plugin-upgrade.ts" "$state/config.json" "$state/previous-lock.json" \
  "$state/candidate-lock.json" "$state/candidate-config.json"
kube create secret generic wrongform-candidate-installation \
  --from-file=config.json="$state/candidate-config.json" \
  --from-file=installation-url="$state/installation-url" >&2

rollout "$previous_loaded" wrongform-installation
describe_rollout_pods "$previous_loaded" "$previous_runtime_id" > "$state/previous-pods.json"
verify_rollout_secrets wrongform-installation false > "$state/previous-secret-pods.json"
core_migrations > "$state/migrations-before.json"
jq -e 'type == "array" and length > 0' "$state/migrations-before.json" > /dev/null

printf 'wf_live_%s.tnt_00000000000000000000000001' \
  "$(openssl rand -base64 32 | tr '/+' '_-' | tr -d '=\n')" > "$state/token"
test "$(wc -c < "$state/token")" -eq 82
key_digest=$(openssl dgst -sha256 -r < "$state/token" | cut -d ' ' -f1)
key_prefix=$(cut -c1-12 "$state/token")
openssl rand -hex 32 | tr -d '\n' > "$state/member-password"
test "$(wc -c < "$state/member-password")" -eq 64
member_hash=$(docker run --rm -i --network none --platform "$platform" --entrypoint sh "$previous_loaded" -ec '
  cd "$(readlink -f node_modules/@wrongform/cli)"
  exec node --input-type=module -e "$1"
' hash-password '
  import { readFileSync } from "node:fs"
  import { hashPassword } from "@wrongform/kernel"
  process.stdout.write(await hashPassword(readFileSync(0, "utf8")))
' < "$state/member-password")
test -n "$member_hash"
kube exec -i postgres -- psql -X --quiet --set=ON_ERROR_STOP=1 --username=wrongform --dbname=wrongform \
  --set="key_prefix=$key_prefix" --set="key_digest=$key_digest" --set="member_hash=$member_hash" \
  --set="pdf_enabled=$pdf_enabled" < "$root/upgrade-fixture.sql" >&2
kube create secret generic upgrade-fixture --from-file=token="$state/token" --from-file=password="$state/member-password" >&2

kube create configmap upgrade-probe --from-file="$root/upgrade-probe.mjs" \
  --from-file="$root/upgrade-data-probe.mjs" --from-file="$root/upgrade-document-probe.mjs" >&2
jq -n --arg image "$candidate_loaded" --arg pdfEnabled "$pdf_enabled" '{
  apiVersion: "v1", kind: "Pod", metadata: {name: "upgrade-probe"},
  spec: {
    automountServiceAccountToken: false, restartPolicy: "Never", activeDeadlineSeconds: 420,
    securityContext: {fsGroup: 1000},
    containers: [{
      name: "probe", image: $image, imagePullPolicy: "Never",
      command: ["node", "/probe/upgrade-probe.mjs"],
      env: [{name: "WRONGFORM_PROBE_DOCUMENTS", value: $pdfEnabled}],
      readinessProbe: {exec: {command: ["test", "-f", "/tmp/upgrade-ready"]}, periodSeconds: 1},
      volumeMounts: [
        {name: "probe", mountPath: "/probe", readOnly: true},
        {name: "fixture", mountPath: "/run/upgrade-fixture", readOnly: true}
      ]
    }],
    volumes: [
      {name: "probe", configMap: {name: "upgrade-probe"}},
      {name: "fixture", secret: {secretName: "upgrade-fixture", defaultMode: 288}}
    ]
  }
}' > "$state/probe.json"
kube apply -f "$state/probe.json" >&2
if ! kube wait --for=condition=Ready pod/upgrade-probe --timeout=90s >&2; then
  kube logs upgrade-probe >&2
  exit 1
fi
candidate_runtime_id=$(kube get pod upgrade-probe -o jsonpath='{.status.containerStatuses[0].imageID}')
test -n "$candidate_runtime_id"
kube exec upgrade-probe -- touch /tmp/upgrade-start
rollout "$candidate_loaded" wrongform-candidate-installation
jq -er '.[] | "pod/" + .name' "$state/previous-pods.json" > "$state/previous-pod-names"
while IFS= read -r pod; do
  kube wait --for=delete "$pod" --timeout=60s >&2
done < "$state/previous-pod-names"
describe_rollout_pods "$candidate_loaded" "$candidate_runtime_id" > "$state/candidate-pods.json"
renderer_ready=true
if [ "$pdf_enabled" = true ]; then
  kube wait --for=create pod -l 'app.kubernetes.io/instance=wrongform,app.kubernetes.io/component=renderer' --timeout=45s >&2
fi
verify_rollout_secrets wrongform-candidate-installation "$pdf_enabled" "$renderer_tls" > "$state/candidate-secret-pods.json"
kube exec upgrade-probe -- touch /tmp/upgrade-finished
if [ "$pdf_enabled" = true ] && ! kube rollout status deployment/wrongform-renderer --timeout=75s >&2; then
  renderer_ready=false
  printf '%s\n' 'The renderer did not become ready before the document probes.' >&2
  report_renderer_startup_logs
fi

probe_timeout=45s
if [ "$pdf_enabled" = true ]; then
  kube exec upgrade-probe -- touch /tmp/upgrade-document-probes
  probe_timeout=120s
fi
probe_exit='{.status.containerStatuses[0].state.terminated.exitCode}'
if ! kube wait --for="jsonpath=$probe_exit" pod/upgrade-probe --timeout="$probe_timeout" >&2 ||
  [ "$(kube get pod upgrade-probe -o "jsonpath=$probe_exit")" != 0 ]; then
  kube logs upgrade-probe >&2
  exit 1
fi
printf 'null\n' > "$state/renderer-evidence.json"
if [ "$pdf_enabled" = true ]; then
  if [ "$renderer_ready" = false ]; then exit 1; fi
  kube rollout status deployment/wrongform-renderer --timeout=45s >&2
  kube get pods -l 'app.kubernetes.io/instance=wrongform,app.kubernetes.io/component=renderer' -o json |
    jq -er --arg image "$renderer_loaded" '
      .items |
      select(length == 1 and .[0].spec.containers[0].image == $image and .[0].status.containerStatuses[0].ready) |
      .[0] |
      {name: .metadata.name, runtimeId: (.status.containerStatuses[0].imageID | strings | select(length > 0)),
        seccomp: .spec.containers[0].securityContext.seccompProfile.localhostProfile}
    ' > "$state/renderer-pod.json"
  jq --arg loadedAs "$renderer_loaded" --arg configurationDigest "$renderer_configuration_digest" \
    --argjson rendererTls "$renderer_tls" --slurpfile pod "$state/renderer-pod.json" \
    '{renderer: (. + {$loadedAs, runtimeId: $pod[0].runtimeId, $configurationDigest}), rendererPod: $pod[0].name}
      + (if $rendererTls then {$rendererTls} else {} end)
      + (if $pod[0].seccomp then {rendererSeccompProfile: $pod[0].seccomp} else {} end)' \
    "$state/renderer-image.json" > "$state/renderer-evidence.json"
fi
kube logs upgrade-probe > "$state/probe-report.json"
core_migrations > "$state/migrations-after.json"
jq -en --slurpfile before "$state/migrations-before.json" --slurpfile after "$state/migrations-after.json" \
  '($before[0] - $after[0]) == []' > /dev/null
if ! jq -e '
  (.samples | length == 2 and all(.[]; .attemptsDuringUpgrade >= 10 and .errors == 0)) and
  (.data.publicationRetained and .data.originalResponseRetained and .data.responseAcceptedAfterUpgrade and
    .data.managementSessionRetained == true and .data.passwordLoginAfterUpgrade == true and
    .data.responseNumbers == [1, 2])
' "$state/probe-report.json" > /dev/null; then
  printf '%s\n' 'The upgrade probe did not satisfy the availability and data assertions.' >&2
  exit 1
fi

jq --slurpfile previous "$state/previous-image.json" --slurpfile candidate "$state/candidate-image.json" \
  --arg previousLoaded "$previous_loaded" --arg candidateLoaded "$candidate_loaded" \
  --arg candidateConfigurationDigest "$candidate_configuration_digest" \
  --arg previousRuntimeId "$previous_runtime_id" --arg candidateRuntimeId "$candidate_runtime_id" \
  --arg platform "$platform" \
  --slurpfile previousPods "$state/previous-pods.json" --slurpfile candidatePods "$state/candidate-pods.json" \
  --slurpfile previousSecrets "$state/previous-secret-pods.json" --slurpfile candidateSecrets "$state/candidate-secret-pods.json" \
  --slurpfile optionalSecrets "$state/optional-secret-projections.json" \
  --slurpfile renderer "$state/renderer-evidence.json" \
  --slurpfile before "$state/migrations-before.json" --slurpfile after "$state/migrations-after.json" '
  {
    platform: $platform,
    previous: ($previous[0] + {loadedAs: $previousLoaded, runtimeId: $previousRuntimeId}),
    candidate: ($candidate[0] + {loadedAs: $candidateLoaded, runtimeId: $candidateRuntimeId, configurationDigest: $candidateConfigurationDigest}),
    previousPods: $previousPods[0],
    candidatePods: $candidatePods[0],
    secretProjections: {previous: $previousSecrets[0], candidate: $candidateSecrets[0]},
    optionalSecretProjections: $optionalSecrets[0],
    samples: .samples,
    coreMigrations: {
      before: ($before[0] | length),
      after: ($after[0] | length),
      added: (($after[0] - $before[0]) | map(.name))
    },
    data: (.data | del(.documents))
  } + (if $renderer[0] then {documents: (.data.documents + $renderer[0])} else {} end)' "$state/probe-report.json"
