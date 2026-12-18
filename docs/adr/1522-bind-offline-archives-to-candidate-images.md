# ADR 1522 — Bind offline archives to candidate images

Status: Accepted

## Context

The offline signature covers the image archive and SBOM bytes. Release
acceptance also needs to connect both archived image configurations to
the selected source revision.

## Decision

For candidate signing, record the application and renderer image IDs
and selected revision in the signed digest manifest. Read both image
configurations from the archive and check their digests and revision
labels. Require a matching candidate and an SBOM in release verification.

## Consequences

An operator can verify the exact candidate archive before loading it.
Existing archives still support general offline verification. Candidate
archives require the operator's trusted key.
