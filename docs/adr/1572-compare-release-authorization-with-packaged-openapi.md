# ADR 1572 — Compare release authorization with packaged OpenAPI

Status: Accepted

## Context

The candidate check confirms that the authorization report's total
matches its own operation list. An omitted operation can leave those
totals consistent.

## Decision

Download the packaged OpenAPI document from the same CI run. Compare
the operation identifiers, methods, paths and authentication categories
with the authorization report. Reject omissions, duplicates and extra
operations before accepting the scope matrices.

## Consequences

The candidate gate verifies the report against the packaged API's
operation inventory. Phase 7's authorization scenarios remain a
separate requirement.
