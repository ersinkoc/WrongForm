# ADR 1102 — Deliver workflow inbox notices on assigned databases

Status: Accepted

## Context

Workflow task and run events are dispatched from the assigned database. User accounts, role grants and notification preferences stay on the primary.

## Decision

Resolve tasks and runs at the content placement. Verify the active primary workspace, eligible members and channel preferences. Create the inbox row and opaque recipient reference in one idempotent target transaction through the scoped platform path. Deliver the refresh signal on the primary. Retried source events may repeat the signal and reuse the same inbox row.

## Consequences

Assigned events populate the same member inbox as shared events. The application role keeps the existing recipient checks.
