# ADR 1588 — Bind the Helm document rehearsal to the release renderer

Status: Accepted

## Context

The optional Kind document rehearsal can verify a split deployment. The
regular upgrade report does not record its results or renderer identity.

## Decision

Record the authorization, preview and queued PDF outcomes alongside the
renderer image used by the Kind rehearsal. Accept a renderer registry digest
in the Helm workflow. Verify the renderer revision and bind its imported
configuration digest to the renderer from the candidate's verified CI archive.
Require this evidence for candidates that include the split deployment task.

## Consequences

Ordinary upgrade reports still describe database and session continuity.
Candidates with the document requirement also need a successful private
document rehearsal. The check grants no renderer network access.
