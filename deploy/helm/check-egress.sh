#!/bin/sh
set -eu
directory=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
chart="$directory/wrongform"

default=$(helm template egress-fixture "$chart")
if printf '%s\n' "$default" | grep -Eq '^  name: egress-fixture-(api|worker)-egress$'; then
  printf '%s\n' 'The chart enabled egress isolation without an explicit setting.' >&2
  exit 1
fi
helm template egress-fixture "$chart" --set-json api.egress=null --set-json worker.egress=null >/dev/null
helm template egress-fixture "$chart" --set-json renderer.external=null >/dev/null

api=$(helm template egress-fixture "$chart" --set api.egress.enabled=true --show-only templates/egress.yaml)
printf '%s\n' "$api" | grep -Fqx '  name: egress-fixture-api-egress'
printf '%s\n' "$api" | grep -Fqx '  egress: []'
if printf '%s\n' "$api" | grep -Fqx '  name: egress-fixture-worker-egress'; then
  printf '%s\n' 'Turning on API isolation also selected the worker.' >&2
  exit 1
fi

worker=$(helm template egress-fixture "$chart" --set worker.egress.enabled=true --set renderer.enabled=true \
  --set-json 'worker.egress.rules=[{"to":[{"ipBlock":{"cidr":"192.0.2.0/28"}}],"ports":[{"port":443}]}]' \
  --show-only templates/egress.yaml)
printf '%s\n' "$worker" | grep -Fqx '  name: egress-fixture-worker-egress'
printf '%s\n' "$worker" | grep -Fq 'cidr: 192.0.2.0/28'
printf '%s\n' "$worker" | grep -Fq 'app.kubernetes.io/component: renderer'
printf '%s\n' "$worker" | grep -Fq 'port: 3000'

if printf '%s\n' "$default" | grep -Fq 'WRONGFORM_PDF_WORKER_RENDERING'; then
  printf '%s\n' 'The chart enabled queued PDF rendering without a renderer.' >&2
  exit 1
fi
applications=$(helm template egress-fixture "$chart" --set renderer.enabled=true --show-only templates/application.yaml)
api_app=$(printf '%s\n' "$applications" | awk '/^  name: egress-fixture-api$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
worker_app=$(printf '%s\n' "$applications" | awk '/^  name: egress-fixture-worker$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
printf '%s\n' "$api_app" | grep -Fq 'WRONGFORM_PDF_WORKER_RENDERING'
printf '%s\n' "$worker_app" | grep -Fq 'WRONGFORM_PDF_RENDERER_ORIGIN'
printf '%s\n' "$worker_app" | grep -Fq 'WRONGFORM_PDF_RENDERER_TOKEN_FILE'
if printf '%s\n' "$api_app" | grep -Eq 'WRONGFORM_PDF_RENDERER_|mountPath: /run/wrongform-renderer' ||
   printf '%s\n' "$worker_app" | grep -Fq 'WRONGFORM_PDF_WORKER_RENDERING'; then
  printf '%s\n' 'PDF worker transport and API queue settings must remain in their deployment.' >&2
  exit 1
fi

renderer=$(helm template egress-fixture "$chart" --set renderer.enabled=true --show-only templates/renderer.yaml)
startup=$(printf '%s\n' "$renderer" | sed -n '/^          startupProbe:$/,/^          readinessProbe:$/p')
printf '%s\n' "$startup" | grep -Fqx '            httpGet: { path: /healthz, port: http }'
printf '%s\n' "$startup" | grep -Fqx '            periodSeconds: 5'
printf '%s\n' "$startup" | grep -Fqx '            failureThreshold: 12'

printf '%s\n' "$worker_app" | grep -Fq 'http://renderer:3000'
tls=$(helm template egress-fixture "$chart" --set renderer.enabled=true --set renderer.tls.enabled=true \
  --set renderer.tls.caSecret=fixture-trust --set renderer.tls.certificateSecret=fixture-certificate)
tls_api=$(printf '%s\n' "$tls" | awk '/^  name: egress-fixture-api$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
tls_worker=$(printf '%s\n' "$tls" | awk '/^  name: egress-fixture-worker$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
tls_renderer=$(printf '%s\n' "$tls" | awk '/^  name: egress-fixture-renderer$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
printf '%s\n' "$tls_worker" | grep -Fq 'https://renderer:3000'
printf '%s\n' "$tls_worker" | grep -Fq 'WRONGFORM_PDF_RENDERER_CA_FILE'
printf '%s\n' "$tls_worker" | grep -Fq 'secretName: "fixture-trust"'
printf '%s\n' "$tls_renderer" | grep -Fq 'secretName: "fixture-certificate"'
printf '%s\n' "$tls_renderer" | grep -Fq 'secretName: "fixture-trust"'
printf '%s\n' "$tls_renderer" | grep -Fq 'WRONGFORM_RENDERER_TLS_KEY_FILE'
test "$(printf '%s\n' "$tls_renderer" | grep -Fc "servername: 'renderer'")" -eq 3
test "$(printf '%s\n' "$tls_renderer" | grep -Fc 'rejectUnauthorized: true')" -eq 3
if printf '%s\n' "$tls_api" | grep -Eq 'fixture-trust|fixture-certificate|WRONGFORM_PDF_RENDERER_' ||
   printf '%s\n' "$tls_worker" | grep -Eq 'fixture-certificate|tls\.key' ||
   printf '%s\n' "$tls_renderer" | grep -Fq 'httpGet:'; then
  printf '%s\n' 'Renderer TLS must keep its private key on the renderer and verify every health probe.' >&2
  exit 1
fi
renderer_policy=$(printf '%s\n' "$renderer" | awk '/^kind: NetworkPolicy$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
tls_policy=$(printf '%s\n' "$tls" | awk '/^kind: NetworkPolicy$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
test -n "$renderer_policy"
test "$renderer_policy" = "$tls_policy"
for setting in caSecret certificateSecret; do
  if helm template egress-fixture "$chart" --set renderer.enabled=true --set renderer.tls.enabled=true \
    --set-string "renderer.tls.$setting=" >/dev/null 2>&1; then
    printf '%s\n' "Renderer TLS accepted an empty $setting." >&2
    exit 1
  fi
done

reject_rules() {
  if helm template egress-fixture "$chart" --set api.egress.enabled=true \
    --set-json "api.egress.rules=$1" >/dev/null 2>&1; then
    printf 'An unbounded egress rule passed validation: %s\n' "$1" >&2
    exit 1
  fi
}
reject_rules '[{"ports":[{"port":5432}]}]'
reject_rules '[{"to":[{"ipBlock":{"cidr":"192.0.2.0/28"}}]}]'
reject_rules '[{"to":[{}],"ports":[{"port":5432}]}]'
reject_rules '[{"to":[{"namespaceSelector":{}}],"ports":[{"port":5432}]}]'
reject_rules '[{"to":[{"ipBlock":{"cidr":"0.0.0.0/0"}}],"ports":[{"port":443}]}]'
reject_rules '[{"to":[{"ipBlock":{"cidr":"::/0"}}],"ports":[{"port":443}]}]'

external=$(helm template egress-fixture "$chart" --set worker.egress.enabled=true --set api.egress.enabled=true \
  --set renderer.external.enabled=true --set-string renderer.external.address=10.42.0.17 \
  --set renderer.external.port=8443 --set renderer.existingSecret=external-token --set renderer.tls.caSecret=external-ca)
external_worker=$(printf '%s\n' "$external" | awk '/^  name: egress-fixture-worker$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
external_api=$(printf '%s\n' "$external" | awk '/^  name: egress-fixture-api$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
external_egress=$(printf '%s\n' "$external" | awk '/^  name: egress-fixture-worker-egress$/ { print_doc=1 } /^---$/ { print_doc=0 } print_doc')
printf '%s\n' "$external_worker" | grep -Fxq '              value: "https://10.42.0.17:8443"'
printf '%s\n' "$external_worker" | grep -Fq 'WRONGFORM_PDF_RENDERER_CA_FILE'
printf '%s\n' "$external_worker" | grep -Fq 'secretName: "external-token"'
printf '%s\n' "$external_worker" | grep -Fq 'secretName: "external-ca"'
printf '%s\n' "$external_api" | grep -Fq 'WRONGFORM_PDF_WORKER_RENDERING'
printf '%s\n' "$external_egress" | grep -Fq 'cidr: "10.42.0.17/32"'
printf '%s\n' "$external_egress" | grep -Fq 'port: 8443'
if printf '%s\n' "$external_api" | grep -Eq '10\.42\.0\.17|WRONGFORM_PDF_RENDERER_|external-token|external-ca' ||
   printf '%s\n' "$external" | grep -Eq '^  name: (renderer|egress-fixture-renderer)$'; then
  printf '%s\n' 'External renderer mode exposed the worker transport or installed the bundled renderer.' >&2
  exit 1
fi

reject_external() {
  if helm template egress-fixture "$chart" --set renderer.external.enabled=true \
    --set-string renderer.external.address=10.42.0.17 --set worker.egress.enabled=true \
    --set api.egress.enabled=true "$@" >/dev/null 2>&1; then
    printf 'An invalid external renderer setting passed: %s\n' "$*" >&2
    exit 1
  fi
}
reject_external --set renderer.enabled=true
reject_external --set worker.egress.enabled=false
reject_external --set api.egress.enabled=false
reject_external --set-string renderer.external.address=8.8.8.8
reject_external --set-string renderer.external.address=127.0.0.1
reject_external --set-string renderer.external.address=10.0.0.999
reject_external --set-string renderer.external.address=10.0.0.1/24
reject_external --set renderer.external.port=0
reject_external --set-string renderer.existingSecret=
reject_external --set-string renderer.tls.caSecret=

printf '%s\n' 'Helm egress, renderer startup and renderer TLS checks passed.'
