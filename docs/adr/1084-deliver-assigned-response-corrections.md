# ADR 1084 — Deliver assigned response corrections

Status: Accepted

## Context

The current response, its verified contact proof, and its correction requests can live on a dedicated database. Workspace authorization, encryption keys, branding, and mail configuration are on the primary.

## Decision

Create the request and its delivery event on the response target. Reserve the existing opaque link's routing digest on the primary. Resolve the recipient from the original response and verify it with primary keys. Use primary workspace state and mail configuration. The assigned delivery worker can restore the same locator before sending.

## Consequences

The existing note, field restrictions, replay behavior and expiry apply. The verified address, note, and opaque link stay out of the outbox. Completing the public correction uses the response transaction.
