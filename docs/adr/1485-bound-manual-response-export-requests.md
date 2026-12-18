# ADR 1485 — Bound manual response export requests

Status: Accepted

## Context

An interactive export can queue a large read and file write. The document
batch API already limits interactive requests that enqueue similar work.

## Decision

Apply the same request budget of 12 per 10 minutes to the response export
creation endpoint. Use a separate shared limiter bucket per organization and
authenticated actor, across form and format choices. Requests consume budget
before the export handler, including retries. For an admitted replay, the
existing idempotency key still returns the original job. Respond with 429 and
`Retry-After` when the budget is spent.

## Consequences

Existing status and download requests and scheduled exports keep their own
paths. A refused creation request writes neither a job nor an outbox event.
