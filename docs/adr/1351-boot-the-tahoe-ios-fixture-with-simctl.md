# ADR 1351 — Boot the Tahoe iOS fixture with simctl

Status: Trial completed and superseded by ADR 1352

## Context

The [first macOS 26 ARM64 trial](https://github.com/ersinkoc/WrongForm/actions/runs/49956149180/job/153979709267) installed iOS 16.0 with Xcode 26.6. Its GUI-launched test device did not reach `Booted` within the polling deadline. Earlier macOS 15 experiments found a startup conflict when multiple commands tried to boot the same simulator.

## Decision

Use one explicit `simctl boot` request for the manually selected macOS 26 trial. Open the Simulator window for that device only after the boot status command succeeds. Keep the existing GUI-first boot on macOS 15. Limit direct boot to 60 seconds and the Simulator window command to 30 seconds.

## Consequences

The macOS 26 run separates the boot command from foregrounding the simulator. The iOS version, SafariDriver session, HTTPS form and persisted-response assertions remain the same.

The [ARM64 trial](https://github.com/ersinkoc/WrongForm/actions/runs/49958554504/job/153987780668) returned from the boot command, but state queries never reported `Booted` before their deadline.
