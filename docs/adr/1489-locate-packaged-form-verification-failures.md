# ADR 1489 — Locate packaged form verification failures

Status: Accepted

## Context

The hosted Linux matrix stopped in the mobile form journey on the previous
Edge release and assigned storage. The Mailpit timeout did not show whether
the browser sent a verification request or the application accepted it.

## Decision

Confirm the dialog shows the synthetic recipient. Observe the same-origin
verification POST and its 204 response, then verify the code input is ready
before polling Mailpit. Identify the browser, storage placement and viewport
journey on failure. Report status without logging request or response bodies.

## Consequences

The journey still requires actual mail delivery, verification and persisted
submission. Browser and placement coverage retain the same acceptance criteria.
