# ADR 1095 — Rotate assigned response envelopes with primary keys

Status: Accepted

## Context

The installation keeps wrapped data keys on the primary database. An assigned organization's live response envelopes reside on its content database.

## Decision

Use the current primary key to rewrite bounded batches on the current content target. Check placement and ownership before each assigned batch. Preserve response and content revisions. The assigned platform transaction emits an audit event with response identifiers and the new key version. Shared maintenance selects organizations placed on the primary.

## Consequences

The existing local key rotation command applies to both placements. Assigned records are rewritten with no wrapped keys copied to the content database. A failed batch preserves its envelopes for the next run.
