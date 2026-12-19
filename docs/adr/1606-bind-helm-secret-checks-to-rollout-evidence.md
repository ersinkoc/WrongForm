# ADR 1606 — Bind Helm Secret checks to rollout evidence

Status: Accepted

## Context

The Helm rehearsal validates Secret projections before and after the
upgrade. Its downloadable report does not identify the pods it checked.

## Decision

Record only the name and role of each pod that passed the Secret check.
Match those pairs to the observed previous and candidate API and worker
deployments. When the renderer is enabled, match its pod to the ready
renderer observed by the same rehearsal. Require the evidence for release
candidates that include the completed evidence task P8-T16aq.

## Consequences

Older candidates retain their existing evidence rules. The report excludes
Secret names, values, and raw Pod specifications.
