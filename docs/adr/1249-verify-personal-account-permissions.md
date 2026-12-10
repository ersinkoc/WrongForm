# ADR 1249 — Verify personal account permissions

Status: Accepted

## Context

Personal security routes read and modify the authenticated account. An
organization's owner has the same account boundary as its other members.

## Decision

Exercise profile, organization selection, sign-out, session revocation,
password changes, stored passkeys and authenticator enrollment in two
organizations with all five default roles. Check account ownership using
real database rows and the first-party TOTP provider.

## Consequences

The report distinguishes account identity from organization authority.
Existing packaged WebAuthn tests continue to verify browser registration.
