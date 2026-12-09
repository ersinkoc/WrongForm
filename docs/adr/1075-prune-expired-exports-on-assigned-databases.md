# ADR 1075 — Prune expired exports on the assigned database

Status: Accepted

## Context

The installation can opt in to removing expired export bytes. An export and its file record can move to a dedicated database while the storage object keeps the same key.

## Decision

Apply the existing opt-in schedule and seven-day eligibility rules at the current database placement. Lock placement and the owned file before removal. Preserve the export and file metadata. An assigned cleanup records the same audit action through its transactional outbox and the primary audit chain.

## Consequences

The retained primary copy cannot remove the object after a move. Repeating an assigned cleanup preserves one audit record. Failed storage removal keeps the file eligible for retry.
