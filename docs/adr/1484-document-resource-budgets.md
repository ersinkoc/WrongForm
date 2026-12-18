# ADR 1484 — Document resource budgets for expensive operations

Status: Accepted

## Context

Several operations can outlive an ordinary HTTP request or use substantial
database, renderer, or worker capacity. Their limits are implemented at
different boundaries.

## Decision

Document which operations enqueue work, where readers retrieve results, and
which limits and deadlines apply to synchronous work. Record the evidence
for the bundled deployment and verify the renderer's pending capacity,
cancellation, and handoff behavior with a deterministic test.

## Consequences

Operators have a single reference for backpressure and timeouts. Deployment
capacity and workload-wide isolation still require separate evidence.
