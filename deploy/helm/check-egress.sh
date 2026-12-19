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

printf '%s\n' 'Helm egress and renderer startup checks passed.'
