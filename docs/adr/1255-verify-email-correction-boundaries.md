# ADR 1255 — Verify emailed correction boundaries

Status: Accepted

## Context

The current bearer and legacy correction endpoints both use an emailed
authorization to reach a specific response and publication.

## Decision

Verify both transports with two organizations, each with a separate
management account, original publication, response and verified recipient.
Process real outbox deliveries in a local fixture. Compare recovery,
one-time authorization, field options, validation and edits.

## Consequences

The report records twelve scoped APIs. Using a different response revision
or requesting a field outside the correction does not change either response.
