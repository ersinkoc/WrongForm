# ADR 1234 — Verify default workflow execution and task permissions

Status: Accepted

## Context

Workflow managers can control a run. Decisions and member task lists depend
on the active assignment and access to the underlying response.

## Decision

Exercise workflow run and task routes with all five default roles in two
PostgreSQL organizations. Test run management, scoped task lists,
reassignment, individual decisions and atomic batch approval. Verify
work records and decisions using the real approval step implementation.

## Consequences

Workflow managers can reassign an eligible task while decision routes still
require an active assignment. The report distinguishes these permissions.
