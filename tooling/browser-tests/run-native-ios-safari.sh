#!/usr/bin/env bash
set -euo pipefail

report=${1:?Pass --install-runtime or a native iOS browser report path}
runtime=com.apple.CoreSimulator.SimRuntime.iOS-16-0
device_type=com.apple.CoreSimulator.SimDeviceType.iPhone-14

has_runtime() {
  xcrun simctl list -j runtimes | jq -e --arg runtime "$runtime" '
    any(.runtimes[]; .identifier == $runtime and .isAvailable)
  ' >/dev/null
}

wait_for_booted_device() {
  local device_id=$1 attempt
  for ((attempt = 0; attempt < 60; attempt++)); do
    if xcrun simctl list -j devices "$device_id" | jq -e --arg device "$device_id" '
      any(.devices[][]; .udid == $device and .state == "Booted")
    ' >/dev/null; then
      return 0
    fi
    sleep 2
  done
  printf 'The iOS 16.0 Simulator did not reach Booted state.\n' >&2
  return 1
}

capture_simulator_state() {
  local diagnostics_dir=$1
  mkdir -p -- "$diagnostics_dir" || return
  if ! xcrun simctl io "$device" screenshot "$diagnostics_dir/screen.png"; then
    printf 'Could not capture the iOS Simulator screen.\n' >&2
  fi
  if ! xcrun simctl spawn "$device" launchctl list |
    awk '$3 ~ /(^|:)com[.]apple[.](mobilesafari|webinspectord|WebKit)([.\[]|$)/' >"$diagnostics_dir/services.txt"; then
    printf 'Could not read the iOS Simulator services.\n' >&2
  fi
}

if [[ $report == --install-runtime ]]; then
  if ! has_runtime; then
    xcodebuild -downloadPlatform iOS -buildVersion 16.0
  fi
  has_runtime
  exit
fi

if ! has_runtime; then
  printf 'The iOS 16.0 Simulator runtime is unavailable.\n' >&2
  exit 1
fi

device=''
boot_log=''
remove_device() {
  if [[ -z $device ]]; then return 0; fi
  xcrun simctl shutdown "$device" 2>/dev/null || true
  xcrun simctl delete "$device" || return
  device=''
}
cleanup() {
  remove_device || true
  if [[ -n $boot_log ]]; then rm -f -- "$boot_log"; fi
}
trap cleanup EXIT
boot_log=$(mktemp "${TMPDIR:-/tmp}/wrongform-ios-boot.XXXXXX")
developer_dir=${DEVELOPER_DIR:-$(xcode-select -p)}
simulator_open_args=(-a "$developer_dir/Applications/Simulator.app")
for attempt in 1 2; do
  device=$(xcrun simctl create 'WrongForm Safari iOS 16.0' "$device_type" "$runtime")
  open "${simulator_open_args[@]}" --args -CurrentDeviceUDID "$device"
  wait_for_booted_device "$device"
  LC_ALL=C xcrun simctl bootstatus "$device" 2>&1 | tee "$boot_log"
  if ! grep -Eq '^[[:space:]]*Data Migration Failed[[:space:]]*$' "$boot_log"; then break; fi
  printf 'The iOS 16.0 Simulator failed data migration before Safari could start.\n' >&2
  if [[ $attempt == 2 ]]; then exit 1; fi
  remove_device
  simulator_open_args=(-n "${simulator_open_args[@]}")
  printf 'Retrying the iOS 16.0 boot on a new Simulator device.\n'
done
xcrun simctl launch "$device" com.apple.mobilesafari
if WRONGFORM_NATIVE_IOS_DEVICE="$device" bash tooling/browser-tests/run-native-safari.sh "$report" 2>&1 | tee "$boot_log"; then
  exit 0
else
  status=$?
fi

if [[ -n ${WRONGFORM_NATIVE_IOS_DIAGNOSTICS:-} ]] &&
  grep -Fq 'Error: WebDriver POST /session failed:' "$boot_log" &&
  ! grep -Fq 'Opened native Safari ' "$boot_log"; then
  capture_simulator_state "$WRONGFORM_NATIVE_IOS_DIAGNOSTICS" || true
fi
exit "$status"
