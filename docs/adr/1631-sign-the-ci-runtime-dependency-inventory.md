# ADR 1631 — Sign the CI runtime dependency inventory

Status: Accepted

## Context

The source job and signed archive rehearsal generate the runtime SBOM
independently. Their CycloneDX inventories can describe the same dependency
graph while having different bytes.

## Decision

Generate the runtime SBOM once in the signed archive job. Publish that
file as the standalone inventory and pass the same file to the signer.
Release readiness compares the two artifacts from the selected CI run.
Older candidates retain their existing archive checks.

## Consequences

The standalone inventory is the file covered by the signed archive
manifest. The main workflow runs one SBOM generation per candidate.
The recorded Phase 7 automated results satisfy the security test task.
The ASVS assessments and the Helm document rehearsal remain Phase 7
exit checks.
