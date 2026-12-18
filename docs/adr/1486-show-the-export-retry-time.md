# ADR 1486 — Show the manual export retry time

Status: Accepted

## Context

The export endpoint sends a delay with its rate-limit response. The inbox
shows a generic error, so the user has to guess when to try again.

## Decision

Expose the numeric `Retry-After` delay from a 429 response on the SDK error.
While the export dialog is open, display the local retry time for a positive delay and disable
creation until then. Keep the chosen options. A manual retry with the same
inputs uses the same idempotency key.

## Consequences

Users can continue inspecting their export history while waiting. The
dialog enables the submit button at the deadline. The server still decides
whether to accept each new request. [HTTP Retry-After](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3)
