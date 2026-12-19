# ADR 1628 — Verify packaged purchase correction stages

Status: Accepted

## Context

GitHub run 50445912003 stopped during the purchase correction. Its error
covered the email link, the editor, the save and the next workflow task.

## Decision

Record a fixed step for each stage. Observe the authorization and save
responses alongside the browser actions. Check the saved reference through
the existing authenticated submission read before completing the new task.

## Consequences

Smoke failures identify the fixture amount and stage, with the HTTP status
where available. Proofs, response bodies and raw browser errors stay out of
the report. Authorization and save requests remain single attempts.
