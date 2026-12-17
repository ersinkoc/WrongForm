# ADR 1425 — Plan dashboard report deliveries transactionally

Status: Accepted

## Context

Several workers may observe the same due dashboard report. Role targets can overlap direct member targets, and schedules move with the tenant's content database.

## Decision

Scan due schedules in bounded pages on the active database. Lock the tenant's placement and claim the exact due schedule row. Check the owner, active workspace and recipients against current membership on the primary database. Resolve each eligible user once.

Write one internal outbox request per recipient and advance the schedule in the same content transaction. The request carries the recipient ID, occurrence and schedule revision. Keep the request out of plugin subscriptions. Resolve addresses and report contents during delivery. An overdue schedule advances from the current clock after planning one occurrence.

## Consequences

Concurrent ticks and rolled-back transactions cannot create overlapping delivery plans. Delivery can invalidate a pending request when settings or access change.
