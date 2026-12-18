# ADR 1596 — Observe both Helm document checks

Status: Accepted

## Context

The split Helm rehearsal submits an authenticated preview and PDF job.
A preview failure stops the rehearsal before it can observe an accepted
job. This hides whether the worker can produce its private output.

## Decision

After the anonymous checks pass, verify the preview and queued PDF as
independent paths. On failure report only the observed HTTP and known job
states. A successful evidence record still requires both validations.

## Consequences

The rehearsal can distinguish preview routing, job admission, worker
completion and private download without accepting partial evidence.
