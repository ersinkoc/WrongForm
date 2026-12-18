# ADR 1468 — Record both running images in the Helm upgrade rehearsal

Status: Accepted

## Context

The Helm upgrade report records local image IDs and the candidate pod image IDs. It counts the old pods without checking their roles, readiness or runtime image identities.

## Decision

Validate the previous and candidate deployments with the same pod checks. Compare the previous pods with the bootstrap container and the candidate pods with the probe. Record the observed pods alongside the input images' IDs, available repository digests and revision labels. Emit the report only after the data, migration and availability assertions pass.

## Consequences

Reviewers can identify what both deployments actually ran. A successful local rehearsal can record locally built images, and the 1.0 checklist still requires the selected release image pair by digest.
