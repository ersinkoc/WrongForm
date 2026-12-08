# ADR 0996 — Scope outbox dispatch by storage

Status: Accepted

## Context

A prepared dedicated database can contain exact copies of outbox records. After assignment, the dispatcher must distinguish the retained source copy from the active copy. Organization administration continues to write events to the primary database.

## Decision

The primary dispatcher claims platform and organization-management events, along with content events for organizations assigned to shared storage. A dispatcher for a verified dedicated target claims only the assigned organization's content events. The dedicated dispatcher resolves plugin eligibility through the primary. Each dispatcher marks records and enqueues jobs in a single transaction on its own database.

## Consequences

Copied organization-management events and retained content records remain available for verification. The dispatch filters prevent those copies from producing a second initial queue entry after a move. Target worker lifecycle, delivery retries, and activation follow in subsequent tasks.
