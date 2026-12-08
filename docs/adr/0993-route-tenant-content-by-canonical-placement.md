# ADR 0993 — Route tenant content by canonical placement

Status: Accepted

## Context

The operator can verify a prepared dedicated database. While the source copy is retained, falling back to it after routing changes would expose stale content and could diverge from the active copy. Identity and installation services still require the primary database.

## Decision

Resolve placement from the primary tenant row for each explicitly routed content operation. Reuse verified connection pools for the installation lifetime. A dedicated operation requires the configured physical database, its reserved tenant and an active target row for that tenant. Carry the original tenant identifier into the target's application transaction and keep identity and permission checks on the primary.

## Consequences

An unavailable or mismatched dedicated database returns a service-unavailable error for the affected operation. Shared tenants continue using the primary. Recovery copies remain isolated from live traffic.
