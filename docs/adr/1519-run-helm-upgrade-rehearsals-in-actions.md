# ADR 1519 — Run Helm upgrade rehearsals in Actions

Status: Accepted

## Context

The release checklist requires a verified upgrade between the selected
0.x and 1.0 images. The Kind rehearsal and verifier currently run as
local commands.

## Decision

Add a manual main-branch workflow that checks out the selected candidate,
pulls the two supplied registry digests and checks the candidate revision
label. Use a disposable Kind cluster and the candidate chart. Revalidate
the raw report with the existing release verifier and retain both outputs.

## Consequences

The workflow can produce the registry-pair evidence without an operator's
cluster. The operator still selects the published baseline and candidate
references, and reviews the resulting evidence before release.
