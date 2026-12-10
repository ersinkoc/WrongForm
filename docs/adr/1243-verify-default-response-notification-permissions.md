# ADR 1243 — Verify default response and notification permissions

Status: Accepted

## Context

The inbox combines response access, member-specific notifications and actions
that require edit or removal permissions.

## Decision

Check delivery history, mentions, action selection, bulk changes, response hiding,
and personal notifications and preferences across five roles in two organizations.
Use the local inbox fixture and a registered test action. Verify that refusing an
action does not call its handler.

## Consequences

Ten additional API operations record evidence for the default role matrix.
