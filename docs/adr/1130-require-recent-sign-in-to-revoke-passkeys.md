# ADR 1130 — Require recent sign-in to revoke passkeys

Status: Accepted

## Context

Registering a passkey requires a recent authenticated session. Revocation currently accepts an older session, even though removing a credential changes how the account can sign in.

## Decision

Apply the existing ten-minute passkey management window to revocation. Check the exact presented token and its session in the same transaction that revokes the key. Retain the origin, account, relying party and CSRF checks. Offer sign-in again and a return to account security when the proof is stale.

## Consequences

An eligible recent session can revoke an owned key without an extra prompt. A stale session can still view the key list and must sign in again before making the change.
