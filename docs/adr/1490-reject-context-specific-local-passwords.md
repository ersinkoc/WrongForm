# ADR 1490 — Reject context-specific local passwords

Status: Accepted

## Context

ADR 0951 keeps password admission local and excludes an external breach
catalogue. A minimum length alone still allows the application's name or
the account's sign-in address to serve as a password.

## Decision

At installation setup, authenticated password change and authorized recovery,
compare the entire candidate with `WrongForm`, `Wrong Form`, the account email
and its local part. Compare with NFKC, surrounding whitespace removed and
JavaScript's locale-independent lowercase conversion.
Apply the comparison only for admission. Hash and verify the submitted
password unchanged. Return `validation.password_context` on refusal.

## Consequences

The rule uses data already available in the authenticated transaction.
Refusal keeps the existing credential, sessions and recovery proof usable.
Existing credentials continue to authenticate and can undergo hash upgrades.
