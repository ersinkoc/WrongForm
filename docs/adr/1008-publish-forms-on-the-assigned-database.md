# ADR 1008 — Publish forms on the assigned database

Status: Accepted

## Context

An editor can save a draft on a dedicated database while the public link reads the current publication from that same database.

## Decision

Use the assigned form transaction to lock the draft, validate its referenced scripts, datasets, and media, and write the immutable version. Read workspace authority and effective plugin installations on the primary. Commit the new current version, replay receipt, and publication event together on the assigned database.

## Consequences

The public link can serve the newly published version as soon as the transaction commits. A retry preserves the assigned version and publication event.
