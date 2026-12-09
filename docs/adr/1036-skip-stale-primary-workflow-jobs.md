# ADR 1036 — Skip stale primary workflow jobs

Status: Accepted

## Context

An old workflow step, timer, or advance job can remain in the primary queue after an organization changes its database assignment. The primary database retains a snapshot of the run.

## Decision

The primary workflow worker takes a shared row lock on the active organization and requires its current database assignment to be shared in the run transaction. A job for a moved organization completes without changing workflow state or emitting events.

## Consequences

Old primary jobs cannot run against the retained copy. Shared organizations continue to use their existing worker and retry contracts.
