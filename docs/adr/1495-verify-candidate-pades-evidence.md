# ADR 1495 — Verify the candidate PAdES artifact

Status: Accepted

## Context

CI produces the PAdES evidence package used for the Acrobat Reader review.
Checking the manifest and files manually can miss an incomplete download or
a package taken from a different run.

## Decision

Record the CI run ID when producing the artifact in GitHub Actions. The
release candidate check loads the artifact from that run and validates the
commit, run ID, two profile records, verifier outputs and all seven SHA-256
digests. Require only the manifest and the expected regular files. Expose the
same byte and manifest checks as a local command for reviewer downloads.

## Consequences

Invalid or missing packaged evidence keeps candidate checks open. Acrobat
Reader validation remains a separate release acceptance requirement.
