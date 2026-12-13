# ADR 1305 — Probe Intel Safari startup separately

Status: Accepted

## Context

In CI run 49021393584, the ARM and Intel product journeys each persisted a response using Safari 27.2. The release check requires two consecutive Safari major versions. CI run 48674404439 reported SafariDriver 26.6 on `macos-26-intel` and timed out creating a session before application navigation.

## Decision

Run a manual WebDriver session probe on two fresh `macos-26-intel` instances. Start the bundled driver after its standard enable command. In one instance first open Safari to `about:blank` via Launch Services. Use the same loopback session request in both instances. Record the platform, driver and negotiated browser versions, and close successful sessions.

## Consequences

The probe tests whether launching Safari first changes session creation on the hosted image. The release check continues to require two actual product journeys on consecutive Safari major versions.

Both probe jobs reported macOS 26.7.3 and SafariDriver 27.2. Both reached the loopback driver and timed out during session creation. The updated image no longer supplies Safari 26.6. [Probe run](https://github.com/ersinkoc/WrongForm/actions/runs/49086935928) · [Image release](https://github.com/actions/runner-images/releases/tag/macos-26%2F20261208.0923)
