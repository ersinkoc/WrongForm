# ADR 1364 — Navigate through SafariDriver on Sequoia ARM64

Status: Accepted

## Context

The [direct macOS 15 ARM64 trial](https://github.com/ersinkoc/WrongForm/actions/runs/49999128295/job/154120882524) started iOS 16.0 and MobileSafari with Xcode 16.4. The test certificate installed, but both Launch Services requests for the loopback health URL timed out. The script stopped before SafariDriver could request a session.

## Decision

Select iPhone startup and health navigation independently. In the manual direct macOS 15 ARM64 trial, start MobileSafari normally and let SafariDriver navigate to the loopback health page after attachment. Use the existing driver-side address and response checks and the bounded retry that preserves the running browser. Keep the existing Intel and default macOS 15 ARM64 preparation.

## Consequences

The direct Sequoia ARM64 trial can reach a driver session even when the initial Launch Services URL request in the previous trial timed out. The HTTPS form still requires the installed test certificate and a verified loopback response before proceeding.
