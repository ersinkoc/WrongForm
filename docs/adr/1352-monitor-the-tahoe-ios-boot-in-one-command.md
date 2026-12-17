# ADR 1352 — Monitor the Tahoe iOS boot in one command

Status: Accepted

## Context

The [macOS 26 ARM64 trial](https://github.com/ersinkoc/WrongForm/actions/runs/49958554504/job/153987780668) returned from `simctl boot`, but device state queries timed out and no boot progress was available. Separate launch commands have also competed for the same simulator earlier in this phase.

## Decision

Use the `-b` option of `simctl bootstatus` as the sole boot request on the macOS 26 trial. Keep its eight-minute deadline and stream the migration and system startup stages. After successful boot, open the window for that device and run the same native Safari journey. Use the same command for a replacement device after an explicit migration failure.

## Consequences

The macOS 26 trial can record boot progress without performing separate device state queries. The macOS 15 route, exact iOS version, and persisted response requirements stay in effect.
