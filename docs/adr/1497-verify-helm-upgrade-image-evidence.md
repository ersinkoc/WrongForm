# ADR 1497 — Verify the Helm upgrade report against release images

Status: Accepted

## Context

The Kind rehearsal validates live pod images before writing the upgrade report.
The report did not retain the independently observed bootstrap and probe image
IDs that anchor those checks. Local development reports also use mutable tags.

## Decision

Retain the bootstrap and probe runtime IDs alongside the requested image
references and Docker IDs. The release checker compares the report to both
expected repository digests and the candidate image revision. It checks the
API and worker pod sets, availability counters, migration counts, and data
continuity. Each rollout's pod IDs must match its recorded runtime image ID.

## Consequences

The checker can review reports without connecting to a cluster. Historical or
tag-based reports can still show rehearsal results without passing release
image verification. The operator supplies the actual baseline and candidate
digests for a release rehearsal.
