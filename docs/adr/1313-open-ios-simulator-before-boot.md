# ADR 1313 — Open Simulator before booting the iOS acceptance device

Status: Accepted

## Context

The December 15 job booted the iPhone and launched MobileSafari. SafariDriver still timed out waiting for a remote Safari application. [CI run](https://github.com/ersinkoc/WrongForm/actions/runs/49554381955)

## Decision

Open the selected Xcode's Simulator application with the test device identifier. Simulator owns the boot request. Poll CoreSimulator for that device's `Booted` state, then call `simctl bootstatus` without the boot flag to wait for readiness. A separate `boot` command and a `bootstatus -b` trial both returned code 405 while Simulator was already starting the device. Main branch changes to the launcher or its workflow trigger the iOS 16.0 journey. [First trial](https://github.com/ersinkoc/WrongForm/actions/runs/49777192449) · [Second trial](https://github.com/ersinkoc/WrongForm/actions/runs/49780133309)

## Consequences

The journey still requires a genuine iOS 16.0 SafariDriver session and one persisted response. A shell test verifies the launch order on Linux.
