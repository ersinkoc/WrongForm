# ADR 1625 — Preserve account security while TOTP loads

Status: Accepted

## Context

Account settings load password, passkey, session, and authenticator status
independently. When authenticator status offers enrollment, the page replaces
its initial layout. This can close the password dialog and discard input.

## Decision

Keep the password, passkey, and session sections mounted while authenticator
status changes. Update only the authenticator section. Preserve the existing
session watcher and its response to a revoked session.

## Consequences

A user can finish an open account security action after authenticator status
arrives. The packaged revocation test still exercises a rejected password
request in a visible tab.
