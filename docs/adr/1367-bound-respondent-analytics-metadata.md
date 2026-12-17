# ADR 1367 — Bound respondent analytics metadata

Status: Accepted

## Context

Phase 8 requires form interaction statistics without collecting form values. The client and the ingestion endpoint need the same definition of an event and the same published-form filter.

## Decision

Use a strict shared schema for batches of 1–64 events. Accept only the event's expected published identifier, elapsed whole milliseconds up to one day, blur error flag, or one of two validation categories. Classify required errors as `core.required` and other validation errors as `invalid`.

Filter against the published schema. Drop all events when analytics is disabled. A privacy-restricted request permits only `view` and `submit`. Drop unknown page and field IDs, non-fields, sensitive fields, and excluded fields.

## Consequences

The contract rejects extra properties and arbitrary diagnostic text. The ingestion endpoint must authenticate the session and apply the filter with the session's published version and privacy signals before storage.
