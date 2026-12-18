# ADR 1576 — Verify the backup object inventory

Status: Accepted

## Context

The database archive and the private object inventory come from the same
snapshot. A restore rehearsal compares the row count but can miss differences
in the recorded object metadata.

## Decision

Compare digests of canonical object records from the manifest and the restored
database during `backup verify`. Both sides use the existing inventory order
by file ID with the PostgreSQL C collation. Hash normalized record values so
JSON formatting is irrelevant. Read the database in bounded pages and keep
the current version 1 format.

## Consequences

Verification reports an inventory mismatch without reporting private object
metadata. Operators still verify object bytes with their storage provider.
