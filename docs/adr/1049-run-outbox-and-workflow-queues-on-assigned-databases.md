# ADR 1049 — Run outbox and workflow queues on assigned databases

Status: Accepted

## Context

The assigned workflow worker needs the events that schedule its steps and timers. Outbox dispatch and delivery retries already support a verified tenant assignment.

## Decision

Start the target dispatcher and workflow queue together. Create queues for registered subscribers and run the handlers verified for assigned data and primary authority. Retain the other pending deliveries on the target. Stop subscription polling and both worker groups before closing the target connections.

## Consequences

Workflow events reach the database that owns their work. Unsupported handlers can be enabled in later stages with their pending deliveries preserved. Primary workers continue to serve shared tenants.
