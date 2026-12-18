# ADR 1523 — Retain offline packaging candidate evidence

Status: Accepted

## Context

Compose CI verifies a temporary signed image archive. The candidate
report cannot correlate that rehearsal with the tested image IDs or the
exact SBOM that it signed.

## Decision

Retain the archive and SBOM digests, the two image configuration digests,
and their local Docker IDs after successful rehearsal. Attach the exact
SBOM and stamp the report with the commit and CI run. In candidate
readiness, hash the SBOM again and match the local image IDs to packaged
PDF evidence from the same run.

## Consequences

The report covers the CI rehearsal. Publication still requires a trusted
release key and verification of the released archive.
