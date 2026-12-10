# ADR 1302 — Use the Intel image listed with Safari 26

Status: Accepted

## Context

The macOS 15 Intel runner started returning Safari 27.2. Both native journeys passed in CI run 48669300311, but the two reports no longer cover consecutive major versions. The earlier journey timed out on the macOS 26 Intel runner.

## Decision

Use the system Safari on `macos-26-intel` for the older desktop release. GitHub lists [Safari 26.6 on the Intel image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-Readme.md) and [Safari 27.2 on the ARM64 image](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-arm64-Readme.md). Run the current full product journey and record the bundled driver and reported browser versions.

## Consequences

The release check still requires two consecutive versions and a persisted response from each native journey. An unavailable browser session or mismatched major versions fail CI. The iOS simulator workflow remains independent.
