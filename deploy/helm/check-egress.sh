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

printf '%s\n' 'Helm egress checks passed.'
