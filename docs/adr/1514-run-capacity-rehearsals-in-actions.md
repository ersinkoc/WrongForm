# ADR 1514 — Run capacity rehearsals in Actions

Status: Accepted

## Context

The full installation rehearsal needs substantially more disk space than a
normal CI job. An operator can run it locally, but release verification needs
the raw measurements from a clean checkout of the selected candidate.

## Decision

Provide a manual Actions workflow. Use a standard hosted runner for the
40,000-response smoke rehearsal. Route the explicit full rehearsal to a Linux
runner labelled `wrongform-capacity`. Give each run a disposable loopback
PostgreSQL container and volume and preserve the existing disk forecast.
Upload the raw report and the verdict from the existing capacity checker.

## Consequences

The smoke result verifies the rehearsal path. Full acceptance still requires
the candidate’s exact counts and latency evidence from a full run.
