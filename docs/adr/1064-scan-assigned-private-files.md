# ADR 1064 — Scan assigned private files

Status: Accepted

## Context

A quarantined file can be stored on an assigned content database, while the key for an encrypted attachment remains on the primary database.

## Decision

Consume scan requests on the database that owns the file. Use the current event placement and resolve the key from the primary authority. Verify the input length and digest and record the result on the assigned database.

## Consequences

Assigned uploads leave quarantine through the existing scanner. Encryption keys stay on the primary database and follow-up events belong to the content database.
