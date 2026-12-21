#!/usr/bin/env bash
set -euo pipefail

report=${1:?Provide a path for the native iPhone Safari report}
work=${2:?Provide a directory for the journey logs and diagnostics}

mkdir -p -- "$work"
attempt=0
status=1
output=''
diagnostics=''
while (( attempt < 2 )); do
  attempt=$(( attempt + 1 ))
  output="$work/journey-$attempt.log"
  diagnostics="$work/simulator-$attempt"
  mkdir -p -- "$diagnostics"
  export WRONGFORM_NATIVE_IOS_DIAGNOSTICS="$diagnostics"
  if bash tooling/browser-tests/run-native-ios-safari.sh "$report" 2>&1 | tee "$output"; then
    status=0
    break
  else
    status=$?
  fi
  if ! bash tooling/browser-tests/ios-session-retryable.sh "$output"; then
    break
  fi
  if (( attempt >= 2 )); then
    break
  fi
  printf 'SafariDriver could not attach to the simulator Safari. Retrying the journey on a fresh Simulator device.\n'
done
printf '%s\n' "$output" >"$work/final-journey-log"
printf '%s\n' "$diagnostics" >"$work/final-diagnostics"
printf 'journey_log=%s\n' "$output"
printf 'journey_diagnostics=%s\n' "$diagnostics"
exit "$status"
