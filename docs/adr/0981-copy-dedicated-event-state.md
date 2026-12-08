# ADR 0981 — Copy tenant event state to a dedicated database

Status: Accepted

## Context

The outbox stores events and whether they have been dispatched. Delivery rows hold retry and completion state, and consumption rows prevent repeated effects. Platform events share these tables with tenant events.

## Decision

`copy-events --offline` copies the selected tenant's outbox, deliveries, and consumption records in a single target transaction. It retains payloads, dispatch timestamps, delivery generations, attempts, retry timestamps, and consumption markers. PostgreSQL regenerates the target outbox identities, which the command compares with the copied rows.

The source selection uses the exact tenant ID. A differing or extra row in the reserved target rolls back the transaction. Existing identical rows can be replayed. The command operates during the maintenance window and preserves the source as the routing authority.

## Consequences

The staged records describe event processing state. Transferring work already enqueued in PostgreSQL and activating the per-target dispatcher remain part of the cutover work.
