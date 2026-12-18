# ADR 1505 — Prune unused date and JSON schemas from respondent bundles

Status: Accepted

## Context

The candidate's respondent JavaScript is 119,804 bytes gzip against a
120,000-byte budget. Unused management schemas still include date and JSON
initializers when the respondent uses the shared packages.

## Decision

Extend the respondent build's existing VLD annotation to recognize JSON,
ISO date and ISO datetime schema construction. Recognize these calls only
through the verified VLD import binding. Keep the existing rules for arguments,
unknown methods, function scopes, and schema metadata.

## Consequences

The build can drop unused schema construction and preserve validation used
by the respondent. The same browser targets, JavaScript budget and
packaged Lighthouse journey apply.
