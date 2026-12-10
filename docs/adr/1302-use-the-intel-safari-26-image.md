# ADR 1302 — Use the Intel image listed with Safari 26

Status: Trial completed and runner selection reverted

## Context

The macOS 15 Intel runner started returning Safari 27.2. Both native journeys passed in CI run 48669300311, but the two reports no longer cover consecutive major versions. The earlier journey timed out on the macOS 26 Intel runner.

## Decision

Run the current product journey on `macos-26-intel`, which GitHub lists with [Safari 26.6](https://github.com/actions/runner-images/blob/main/images/macos/macos-26-Readme.md). Record the bundled driver and reported browser versions. [The trial reached SafariDriver and timed out creating a session](https://github.com/ersinkoc/WrongForm/actions/runs/48674404439/job/149608518682). Restore `macos-15-intel` for the working Intel journey and keep the version diagnostics.

## Consequences

The release check requires two consecutive versions and a persisted response from each native journey. Current hosted runner evidence leaves previous-major coverage open. The iOS simulator workflow runs separately.
