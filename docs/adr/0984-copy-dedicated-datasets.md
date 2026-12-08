# ADR 0984 — Copy tenant datasets to a dedicated database

Status: Accepted

## Context

Published forms can resolve options from an organization's active dataset version. Older versions stay in PostgreSQL. Prefix searches use stored search rows that belong to specific dataset versions and row keys.

## Decision

`copy-datasets --offline` copies the selected tenant's dataset metadata, versions, rows and stored search projection in foreign key order. Preserve the active version, archived status and exact stored values. Copy the stored search strings so the target can serve existing prefixes even if its database locale differs from the source.

## Consequences

The target commits the four tables together. An extra or different row in any table aborts the transaction. Repeating the command with the same snapshot returns the same row counts. The primary routing record remains authoritative during staging.
