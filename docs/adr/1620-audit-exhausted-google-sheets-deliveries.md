# ADR 1620 — Audit exhausted Google Sheets deliveries

Status: Accepted

## Context

The Sheets worker audits a permanent provider refusal. A temporary
failure that exhausts the queue's retry budget is only visible in queue
state and operational logs.

## Decision

Send exhausted deliveries to a PostgreSQL failure queue. Recheck
ownership, response state, and the original mapping and connection.
Record a single organization audit entry per failed response event.
Use the source row to coordinate with delivery and an authority
transaction lock to serialize duplicate failure notices.
Record a fixed reason and the event reference.

## Consequences

Operators can identify transfers that did not confirm delivery. Auditing
does not contact Google, retry a write, or copy answers or credentials.
Paused or superseded mappings disregard stale failure notices.
