# ADR 0997 — Keep event retries on the owning database

Status: Accepted

## Context

Recorded delivery attempts can exist in the source and staged database at the same time. A copied retry needs the same placement rules as the original event, through the retry scan and each queued delivery attempt.

## Decision

Use the outbox ownership rule for automatic retries, the delivery worker, and the platform dead-letter operations on each database. Validate the queued event against the stored delivery and recheck placement before invoking the consumer. Each accepted attempt writes its state on the same database that accepted the event. Queue jobs for retained copies complete as stale without effects.

## Consequences

The source cannot restart a retained content retry after assignment. Pending queue transfer and the platform view across all databases are covered by the activation work. Existing backoff, attempt numbers, and generations apply on the owning database.
