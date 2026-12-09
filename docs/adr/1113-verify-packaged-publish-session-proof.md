# ADR 1113 — Verify the packaged publish session proof

Status: Accepted

## Context

The packaged company flow publishes a form using an authenticated browser session. Its API contract requires the session-bound CSRF cookie and request header on writes.

## Decision

Before publishing the fixture, submit the same documented request with the authenticated cookies and without the required header. Assert the CSRF error. Then publish through the ordinary SDK path using its configured session proof and the same idempotency key.

## Consequences

The deployment check verifies the write contract on shared and assigned databases. The subsequent company flow confirms that the successful publication can receive responses.
