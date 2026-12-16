# ADR 1313 — Open Simulator before booting the iOS acceptance device

Status: Accepted

## Context

The December 15 job booted the iPhone and launched MobileSafari. SafariDriver still timed out waiting for a remote Safari application. [CI run](https://github.com/ersinkoc/WrongForm/actions/runs/49554381955)

## Decision

Open the selected Xcode's Simulator application with the test device identifier, following WebKit's startup order. Use `simctl bootstatus -b` to boot the device if needed and wait for readiness. In the first hosted trial Simulator had already booted the device when the separate `simctl boot` command ran and returned code 405. Main branch changes to this runner or its workflow trigger the existing iOS 16.0 journey. [WebKit runner](https://github.com/WebKit/webkit/blob/main/Tools/Scripts/webkitdirs.pm) · [Hosted trial](https://github.com/ersinkoc/WrongForm/actions/runs/49777192449)

## Consequences

The journey still requires a genuine iOS 16.0 SafariDriver session and one persisted response. A shell test verifies the launch order on Linux.
