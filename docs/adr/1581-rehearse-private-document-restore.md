# ADR 1581 — Rehearse restoring a private document

Status: Accepted

## Context

The database-only rehearsal can pass while the independently backed up
document bytes are still missing. A restored document needs both copies and
the original organization access checks.

## Decision

Extend the PostgreSQL restore rehearsal with a synthetic document in local
private storage. Copy the storage tree separately from the database backup.
Run the restored application with an empty storage root, then install the
separate copy and verify the download through the authenticated document route.

## Consequences

CI checks the restored document bytes and access policy together. The
installation backup CLI continues to record private object metadata.
The deployment operator owns the separate copy of the object bytes.
