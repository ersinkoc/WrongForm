# ADR 1493 — Defer scheduled exports when backlogged

Status: Accepted

## Context

Schedules can queue up to twenty response exports for an occurrence. Old
occurrences can become due together after a worker restarts. Manual request
limits do not control this scheduled fan-out.

## Decision

Give scheduled admission a 100-job budget per tenant. Count queued and running
response exports in its content database through a partial index. Serialize
the capacity check and enqueue between schedulers with a tenant transaction
lock. Admit the entire eligible recipient group or leave the occurrence due.
Retry on the next scheduling tick and recheck permissions at that time.

## Consequences

Deferral changes neither the run history nor the next occurrence. Manual jobs
count toward scheduled capacity and use their own HTTP admission policy.
The cap applies to scheduled admission in each tenant's current database.
