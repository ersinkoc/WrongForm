# ADR 1004 — Route published respondent contributions

Status: Accepted

## Context

During a form session, the browser requests dataset options, plugin options, and field validation generated from the pinned publication.

## Decision

Resolve each contribution request through the respondent session's assigned database. Read the pinned field, scripts, and dataset through that transaction. Verify plugin eligibility and tenant settings on the primary. Keep session rate limits and public output contracts unchanged.

## Consequences

The published field and its options stay consistent after an offline database move. A contribution cannot read retained content on the source database.
