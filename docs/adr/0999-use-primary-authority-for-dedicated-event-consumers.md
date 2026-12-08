# ADR 0999 — Use primary authority for dedicated event consumers

Status: Accepted

## Context

The dedicated database holds delivery state and content writes. Plugin enablement and the tenant audit chain reside on the primary database.

## Decision

A processor for dedicated content opens a primary transaction scoped to the event's tenant while it runs the handler. Check the effective plugin and lock its preference in that transaction. Reserve the delivery consumption and apply content effects in the target transaction. The core audit extension appends the event's metadata through the primary tenant transaction. The existing source-event key makes the append idempotent.

## Consequences

The consumer observes current primary eligibility. If the primary audit append succeeds and the target rolls back, a retry completes the target delivery with the same audit row. Dedicated content keeps a single audit chain with organization management.
