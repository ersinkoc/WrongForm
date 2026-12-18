# ADR 1507 — Isolate catalog counters in aggregate evaluations

Status: Accepted

## Context

An aggregate question can look up the model for both planning and explanation.
Running sixty synthetic cases back to back uses the catalog allowance of the
shared fixture organization before the evaluation finishes.

## Decision

Give each synthetic question its own catalog counter in the PostgreSQL
evaluation harness. Use the same rule and database-backed limiter for each
case. Apply this to recorded and local reference evaluations.

## Consequences

Evaluation throughput no longer affects the accuracy result. The application
keeps its organization-wide limit. The tenant AI settings integration test
still verifies enforcement across API and worker gateways.
