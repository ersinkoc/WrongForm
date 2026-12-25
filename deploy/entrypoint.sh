#!/bin/sh
# With DATABASE_URL, one container prepares its own installation before it serves.
# Compose and Helm leave it unset and prepare the installation in separate steps.
set -eu

if [ "${1:-}" = serve ] && [ -n "${DATABASE_URL:-}" ]; then
  node node_modules/@wrongform/cli/dist/compose.js container
  unset DATABASE_URL
fi
exec wrongform "$@"
