# ADR 1483 — Depend on analytics rollups for report acceptance

Status: Accepted

## Context

The form reporting task depends on the full analytics collection task,
including the proposed raw-event retention job. Form reports already read
completed daily rollups. Choice distributions and workflow reports use their
own persisted sources.

## Decision

Use the completed rollup task as the direct dependency for reporting acceptance.
Require a PostgreSQL test showing that reporting still works when the reader
cannot select raw events. Keep raw-event retention in the collection task
and keep all Phase 8 feature tasks in the 1.0 release acceptance gate.

## Consequences

Reporting and downstream features can be accepted on their own evidence.
The retention job still needs its separate approval, implementation and tests.
