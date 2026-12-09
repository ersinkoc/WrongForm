# ADR 1103 — Save response notes and mentions on the assigned database

Status: Accepted

## Context

A response and its timeline follow the current content assignment. Account permissions and notification preferences stay on the primary.

## Decision

Save the note, idempotency receipt, note event and any opted-in inbox notices in a single transaction on the current placement. Verify the primary workspace and permissions before the write. Use the existing scoped platform recipient path for assigned mentions and publish their refresh signal on the primary.

## Consequences

The timeline and notifications remain consistent after assignment. Account data stays on the primary. The note event carries only the note ID.
