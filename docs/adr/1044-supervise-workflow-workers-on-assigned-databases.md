# ADR 1044 — Supervise workflow workers on assigned databases

Status: Accepted

## Context

An assigned database can hold workflow jobs and use primary identity. The normal worker process needs to own the lifecycle of the queue that runs those jobs.

## Decision

Worker processes reconcile active tenant assignments against configured database references. Verify target identity and ownership before opening its workflow queue. Use the existing per-job assignment lock. Stop each queue and release its connections as the assignment becomes inactive or the process shuts down.

## Consequences

The primary worker keeps processing shared organizations while assigned jobs use their own queue. An unavailable target can be retried without stopping healthy queues.
