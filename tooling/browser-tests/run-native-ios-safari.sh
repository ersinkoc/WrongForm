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

install_runtime() (
  local download_log status
  if has_runtime; then return 0; fi
  download_log=$(mktemp "${TMPDIR:-/tmp}/wrongform-ios-download.XXXXXX")
  trap 'rm -f -- "$download_log"' EXIT

  if xcodebuild -downloadPlatform iOS -buildVersion 16.0 2>&1 | tee "$download_log"; then
    has_runtime
    return
  else
    status=$?
  fi
  if ! grep -Eq 'Error Domain=NSURLErrorDomain Code=-1001([^0-9]|$)' "$download_log"; then return "$status"; fi
  if has_runtime; then return 0; fi
  printf 'The iOS 16.0 runtime download timed out. Retrying once.\n' >&2
  xcodebuild -downloadPlatform iOS -buildVersion 16.0
  has_runtime
)

wait_for_booted_device() {
  local device_id=$1 attempt remaining query_timeout deadline=$((SECONDS + 180))
  for ((attempt = 0; attempt < 60; attempt++)); do
    remaining=$((deadline - SECONDS))
    if ((remaining <= 0)); then break; fi
    query_timeout=$((1000 * (remaining < 10 ? remaining : 10)))
    if run_simulator_command 'device state query' "$query_timeout" xcrun simctl list -j devices "$device_id" |
      jq -e --arg device "$device_id" '
      any(.devices[][]; .udid == $device and .state == "Booted")
    ' >/dev/null; then
      return 0
    fi
    if ((SECONDS + 2 >= deadline)); then break; fi
    sleep 2
  done
  printf 'The iOS 16.0 Simulator did not reach Booted state.\n' >&2
  return 1
}

run_simulator_command() {
  LC_ALL=C node --input-type=module - "$@" <<'NODE'
import { spawn } from 'node:child_process'

const [, , action, timeout, command, ...args] = process.argv
const monitor = spawn(command, args, {
  detached: true, stdio: ['ignore', 'pipe', 'pipe'],
})
monitor.stdout.pipe(process.stdout, { end: false })
monitor.stderr.pipe(process.stderr, { end: false })
monitor.once('error', error => {
  process.stderr.write(`${error.message}\n`)
  process.exitCode ??= 1
})
monitor.once('spawn', () => {
  const deadline = setTimeout(() => {
    process.stderr.write(`The iOS 16.0 Simulator ${action} exceeded its deadline.\n`)
    process.exitCode = 124
    try {
      if (monitor.exitCode === null && monitor.signalCode === null) process.kill(-monitor.pid, 'SIGKILL')
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'ESRCH') throw error
      process.stderr.write(`Could not signal the Simulator command group (${error.code}). Stopping the direct command.\n`)
      monitor.kill('SIGKILL')
    } finally {
      monitor.stdout.destroy()
      monitor.stderr.destroy()
      monitor.unref()
    }
  }, Number(timeout))
  monitor.once('close', status => {
    clearTimeout(deadline)
    process.exitCode ??= status ?? 1
  })
})
NODE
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
  install_runtime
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
  run_simulator_command shutdown 30000 xcrun simctl shutdown "$device" || true
  run_simulator_command deletion 30000 xcrun simctl delete "$device" || return
  device=''
}
cleanup() {
  remove_device || true
  if [[ -n $boot_log ]]; then rm -f -- "$boot_log"; fi
}
trap cleanup EXIT
boot_log=$(mktemp "${TMPDIR:-/tmp}/wrongform-ios-boot.XXXXXX")
developer_dir=${DEVELOPER_DIR:-$(xcode-select -p)}
boot_with_simctl=${WRONGFORM_NATIVE_IOS_BOOT_WITH_SIMCTL:-0}
boot_directly=$boot_with_simctl
if [[ ${WRONGFORM_NATIVE_IOS_SEQUOIA_DIRECT_BOOT:-0} == 1 ]]; then boot_directly=1; fi
open_simulator_window() {
  run_simulator_command 'window launch' 30000 \
    open -a "$developer_dir/Applications/Simulator.app" --args -CurrentDeviceUDID "$device"
}
# WebDriver text entry requires the software keyboard; a connected hardware keyboard can drop key events.
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
for attempt in 1 2; do
  device=$(xcrun simctl create 'WrongForm Safari iOS 16.0' "$device_type" "$runtime")
  boot_status_args=("$device")
  if [[ $boot_directly == 1 ]]; then
    printf 'Starting and monitoring the test iPhone with simctl bootstatus.\n'
    boot_status_args+=(-b)
  else
    if [[ $attempt == 2 ]]; then
      run_simulator_command 'replacement boot' 60000 xcrun simctl boot "$device"
    else
      open_simulator_window
    fi
    if ! wait_for_booted_device "$device"; then
      if [[ $attempt == 2 ]]; then exit 1; fi
      remove_device
      printf 'Retrying the unconfirmed iOS 16.0 boot on a new Simulator device with simctl bootstatus.\n'
      boot_directly=1
      continue
    fi
  fi
  run_simulator_command 'boot status' 480000 xcrun simctl bootstatus "${boot_status_args[@]}" 2>&1 | tee "$boot_log"
  if ! grep -Eq '^[[:space:]]*Data Migration Failed[[:space:]]*$' "$boot_log"; then break; fi
  printf 'The iOS 16.0 Simulator failed data migration before Safari could start.\n' >&2
  if [[ $attempt == 2 ]]; then exit 1; fi
  remove_device
  printf 'Retrying the iOS 16.0 boot on a new Simulator device.\n'
done
if [[ $boot_directly == 1 ]]; then
  open_simulator_window
fi
if [[ $boot_with_simctl == 1 ]]; then
  run_simulator_command 'MobileSafari launch' 1080000 xcrun simctl launch "$device" com.apple.mobilesafari
else
  xcrun simctl launch "$device" com.apple.mobilesafari
fi
if WRONGFORM_NATIVE_IOS_DEVICE="$device" bash tooling/browser-tests/run-native-safari.sh "$report" 2>&1 | tee "$boot_log"; then
  exit 0
else
  status=$?
fi

if [[ -n ${WRONGFORM_NATIVE_IOS_DIAGNOSTICS:-} ]] &&
  grep -Fq 'WebDriver POST /session failed:' "$boot_log" &&
  ! grep -Fq 'Opened native Safari ' "$boot_log"; then
  capture_simulator_state "$WRONGFORM_NATIVE_IOS_DIAGNOSTICS" || true
fi
exit "$status"
