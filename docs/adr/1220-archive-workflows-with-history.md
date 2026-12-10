# ADR 1220 — Archive workflows with history

Status: Accepted

## Context

The workflow API specifies a DELETE route. The stored workflow already has an archived status, and active runs depend on immutable publication records.

## Decision

Archive with the current workflow ETag and workspace management permission. Return the updated record and its ETag. Preserve drafts, publications and runs. New manual and automatic starts serialize against the workflow row and only start from a published state. An archive event is recorded once in the content transaction. The designer confirms archiving and keeps the workflow readable.

## Consequences

Previously started runs continue using their pinned definition. Archived drafts remain read-only and available in history. A retried archive with the current ETag returns the existing archived record.
