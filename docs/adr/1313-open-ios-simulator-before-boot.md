# ADR 1313 — Open Simulator before booting the iOS acceptance device

Status: Accepted

## Context

The December 15 job booted the iPhone and launched MobileSafari. SafariDriver still timed out waiting for a remote Safari application. [CI run](https://github.com/ersinkoc/WrongForm/actions/runs/49554381955)

## Decision

Open the selected Xcode's Simulator application with the test device identifier before calling `simctl boot`. This follows WebKit's simulator startup order. Main branch changes to this runner or its workflow trigger the existing iOS 16.0 journey. [WebKit runner](https://github.com/WebKit/webkit/blob/main/Tools/Scripts/webkitdirs.pm)

## Consequences

The journey still requires a genuine iOS 16.0 SafariDriver session and one persisted response. A shell test verifies the launch order on Linux.
