# ADR 1656 — Retain the tested image archive

Status: Accepted

## Context

Helm release evidence must use the application and renderer configurations
verified in main CI. CI retains the application image alone and a report
for both images. The renderer built and tested in CI is discarded.

## Decision

Retain the compressed two-image archive from the signed archive rehearsal
on main pushes, after the packaged document checks pass. Use the same
retention period as the application artifact. Load the archive only after
checking its uncompressed hash, both configuration digests, the candidate
revision, and the CI run against the rehearsal report.

## Consequences

Release operators can transfer the exact tested images into the registry.
The transfer artifact contains the images alone. Registry signing and
publication still use the release operator's approved credentials.
