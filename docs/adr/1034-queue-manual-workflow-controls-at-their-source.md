# ADR 1034 — Queue manual workflow controls at their source

Status: Accepted

## Context

The response workflow tab reads the organization’s assigned database. Its manual actions must update the same run and keep the work requests with the run.

## Decision

Start, cancel, and retry within the assigned content transaction. Check current membership and workspace permissions on the primary database. Evaluate manual start conditions with the primary organization timezone and active plugin inventory, using the response and pinned scripts in the assigned database.

## Consequences

Run state, request replay, and durable work requests share the same database. Retries keep the original workflow publication and the existing conditions for recovery.
