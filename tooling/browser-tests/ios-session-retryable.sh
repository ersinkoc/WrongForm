#!/usr/bin/env bash
set -euo pipefail

log=${1:?Provide the native iPhone Safari journey log path}

# The driver asked for a simulator session and the remote Safari never answered.
grep -Fq 'waiting for its RWIApplication to appear' "$log" || exit 1
# Safari opened, so the journey failed after the session and must not be retried.
if grep -Fq 'Opened native Safari ' "$log"; then exit 1; fi
exit 0
