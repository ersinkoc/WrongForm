# ADR 1208 — Record response and document authorization evidence

Status: Accepted

## Context

Response changes, workflow actions, and PDF operations cross several identity, publication and storage boundaries. Passing HTTP tests need a corresponding entry in the release evidence report.

## Decision

Map response administration, correction, document and workflow cases to the operations they exercise. Verify that removing generation permission from the requester blocks batch status and new signed links as well as a previously issued download.

## Consequences

The report records current permissions on response and document access. Shared and assigned database tests keep distinct evidence identifiers.
