# ADR 1333 — Offer an ARM64 runner for the native iOS proof

Status: Accepted

## Context

[An Intel run](https://github.com/ersinkoc/WrongForm/actions/runs/49857100388/attempts/2) booted iOS 16.0 and opened the loopback health page. Both SafariDriver session requests timed out waiting for the browsing target. [GitHub's macOS 15 ARM64 image](https://github.com/actions/runner-images/blob/main/images/macos/macos-15-arm64-Readme.md#xcode) includes the same Xcode 16.4 release.

## Decision

Allow manual iOS runs on GitHub's `macos-15` ARM64 image. Pushes and manual runs without a runner choice use `macos-15-intel`. ARM64 uses the same service installation as the desktop Safari ARM64 job. Both run the iOS 16.0 participant journey and validate the report's host architecture, viewport, PDF upload method and persisted response count.

## Consequences

ARM64 gives a second hosted environment for the same mobile Safari proof. Consecutive desktop Safari majors are checked separately in the main CI workflow.
