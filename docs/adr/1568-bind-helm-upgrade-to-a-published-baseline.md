# ADR 1568 — Bind the Helm upgrade to a published baseline

Status: Accepted

## Context

The Helm rehearsal can exercise any two images by digest. Candidate
acceptance requires upgrading from a selected published 0.x release.

## Decision

Look up the selected 0.x tag in this repository's GitHub Releases. Its
published release supplies a `wrongform-application-digest.txt` asset
containing the full immutable application image reference on one line.
Verify the asset bytes against GitHub's SHA-256, then match the reference
to the previous image measured in the rehearsal.

## Consequences

The candidate check identifies the verified baseline tag. Standalone
Helm rehearsals remain available for arbitrary image pairs. Candidate
acceptance remains open if the published proof is unavailable.
