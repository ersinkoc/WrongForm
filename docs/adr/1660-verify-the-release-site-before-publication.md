# ADR 1660 — Verify the release site before publication

Status: Accepted

## Context

The candidate evidence workflow also builds sites for preview while acceptance
is open. The publication checklist calls for the site from the accepted run.
The site manifest alone cannot establish that the downloaded files still match
that workflow's build.

## Decision

Record the SHA-256 of the completed site's manifest in the candidate report.
Before publishing, use both artifacts from the accepted evidence run. Verify
candidate acceptance, the manifest digest, the two source run IDs, the
verified catalog digest and an exact inventory of regular site files.
Reject symlinks, missing or additional files, and changed content.

## Consequences

Candidate site previews remain available. The read-only publication check
requires the report from the same evidence run as the site. Any deployment
and release tag are still handled by the release checklist.
