# ADR 1142 — End active organization member sessions

Status: Accepted

## Context

The organization owner can close individual member sessions. During incident response the owner needs to apply the same authorization to several sessions at once.

## Decision

Add a bulk action for one active member and one for all other active members in the selected organization. Both reuse the system-owner, active-account and active-session checks. Lock the target session rows in ID order, revoke them in one transaction, and add one tenant audit entry with the number closed. A repeated request with no eligible sessions returns success.

## Consequences

The owner reviews the organization scope before confirming. Account security continues to offer the owner their own session actions.
