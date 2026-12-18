# ADR 1499 — Limit AI settings connection checks

Status: Accepted

## Context

Every connection check in organization AI settings requests the selected
provider's model list. The generation limit does not cover these requests.

## Decision

Allow twelve connection checks per organization per rolling minute. Share the
PostgreSQL request budget across administrators, API replicas, and the default,
feature, and fallback targets. Consume it after authorization and validation,
before contacting the provider. A rejected request returns 429 with
`Retry-After`.

## Consequences

The connection check retains its 15-second deadline and creates no token
reservation. Model lookups done during generation keep their existing rules.
