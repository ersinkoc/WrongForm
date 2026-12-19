# ADR 1622 — Record optional Helm Secret evidence

Status: Accepted

## Context

The Helm rehearsal checks optional Secret projections before the
upgrade. That result appears only in the job log.

## Decision

Record the completed Kubernetes server dry-run check in the raw
upgrade report. Include the enabled features and the number of
validated workload templates per role. Emit the same entry in the
verification report. For candidates containing this task, require it
when rechecking release evidence.

## Consequences

Release review can distinguish an omitted optional check from a
completed one. Historical reports remain readable. The entry contains
neither workload names nor Secret names, paths, or values.
