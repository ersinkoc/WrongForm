# ADR 1350 — Trial macOS 26 ARM64 for iOS 16.0 Safari

Status: Accepted

## Context

The macOS 15 ARM64 image repeatedly boots iOS 16.0 but fails to attach SafariDriver before navigation. GitHub lists Xcode 26.6 on its macOS 26 ARM64 image. Apple lists simulator support for iOS 15 and later in Xcode 26.6. [Failed ARM64 run](https://github.com/ersinkoc/WrongForm/actions/runs/49946304896/job/153946794944) · [Runner image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md) · [Xcode requirements](https://developer.apple.com/xcode/system-requirements/)

## Decision

Offer a manual macOS 26 ARM64 run with the bundled Xcode 26.6. Keep the existing macOS 15 Intel push job and macOS 15 ARM64 option. Use the same Apple iOS 16.0 simulator and Safari form journey. Record the host operating system, Xcode and SafariDriver versions.

## Consequences

The trial compares a different hosted macOS and Xcode combination while keeping the browser runtime and form acceptance criteria fixed. A report counts only when the native form journey persists one response.
