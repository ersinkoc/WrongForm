# ADR 1099 — Activate a verified dedicated database offline

Status: Accepted

## Context

The installation can copy and verify an organization without changing its live placement. Operators need a repeatable final step within the same maintenance window.

## Decision

Require an explicit offline command. Verify ownership, both migration ledgers, table inventory and all scoped data while holding the placement lock. Activate the staged target before switching the primary placement and recording the audit entry. A retry rechecks the copy when placement is still shared, and checks the active target when placement already matches.

## Consequences

The primary remains authoritative until the verified target is active. The source copy stays available for inspection. Live writes after activation belong to the assigned target.
