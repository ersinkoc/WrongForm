# ADR 1569 — Retry iOS runtime download timeouts

Status: Accepted

## Context

The native iOS job relies on Xcode to install the iOS 16.0 runtime.
A hosted run stopped before boot when the Apple download timed out.

## Decision

Check for an available iOS 16.0 runtime before downloading. If Xcode
reports NSURLErrorDomain code -1001, check availability again and retry
the same download once if needed. Validate runtime availability after
the last successful download. The existing job deadline bounds both
attempts, and other installer failures stop immediately.

## Consequences

The CI job can recover a download timeout in place. The native Safari
journey starts only after the selected runtime is available.
