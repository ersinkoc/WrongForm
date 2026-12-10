#!/usr/bin/env bash
set -euo pipefail

report=${1:?Provide a path for the native iOS browser report}
runtime=com.apple.CoreSimulator.SimRuntime.iOS-16-0
device_type=com.apple.CoreSimulator.SimDeviceType.iPhone-14

has_runtime() {
  xcrun simctl list -j runtimes | jq -e --arg runtime "$runtime" '
    any(.runtimes[]; .identifier == $runtime and .isAvailable)
  ' >/dev/null
}

if ! has_runtime; then
  xcodebuild -downloadPlatform iOS -buildVersion 16.0
fi
has_runtime

device=$(xcrun simctl create 'WrongForm Safari iOS 16.0' "$device_type" "$runtime")
cleanup() {
  xcrun simctl shutdown "$device" 2>/dev/null || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b
WRONGFORM_NATIVE_IOS_DEVICE="$device" bash tooling/browser-tests/run-native-safari.sh "$report"
