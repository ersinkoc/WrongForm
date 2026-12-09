# ADR 1127 — Close other sessions on password change

Status: Accepted

## Context

Account security lists and closes individual sessions. A user changing a local password also needs a way to close sessions on all other devices.

## Decision

Accept an optional `revokeOtherSessions` boolean on the authenticated password-change request. On success, close the account's other sessions in the same transaction as the password update when requested. Preserve the session that supplied the request and record the count in the existing bulk revocation audit event.

## Consequences

Existing clients can continue changing passwords with the two required fields. The account security page offers the option and refreshes the device list on success.
