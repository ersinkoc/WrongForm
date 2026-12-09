# ADR 1062 — Manage assigned document templates

Status: Accepted

## Context

PDF template versions, archived state, and their source documents move with organization content.

## Decision

Read and write template settings on the current content database. Apply primary workspace status, permissions and plugin selections. Keep the existing idempotency, version checks and archive rules.

## Consequences

The editor opens and publishes the latest template. Archive and restore use the active record's revision across a database move.
