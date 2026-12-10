# ADR 1247 — Verify default submission AI permissions

Status: Accepted

## Context

Aggregate answers and response analysis use the organization AI grant and
workspace response access. Stored suggestions are tied to the current
response and source.

## Decision

Exercise the four operations in two PostgreSQL organizations with all five
default roles. Compare organization-specific aggregates and stored results.
Use fixed local model replies for the aggregate and preview paths. Check the
response revision, attachment ownership, and absence of preview writes.

## Consequences

The operation report links the four API contracts to a passing role matrix
without requiring an external model or exposing actual response data.
