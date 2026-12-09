# ADR 1101 — List assigned workflow notifications

Status: Accepted

## Context

An assigned database can hold a member's migrated notifications and their responses. Active membership and workspace access stay on the primary.

## Decision

Use the current content placement for notification reads and read receipts. Filter list results with the primary workspace state and existing recipient and workflow permissions. Publish read receipt refresh signals on the primary so the member's open tabs can reload.

## Consequences

The member can reopen a notification inbox after a move. Recipient and tenant boundaries remain enforced.
