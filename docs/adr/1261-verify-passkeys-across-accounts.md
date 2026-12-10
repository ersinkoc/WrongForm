# ADR 1261 — Verify WebAuthn across independent accounts

Status: Accepted

## Context

The packaged browser flow covers registration and both sign-in roles.
Cross-account challenge scoping also has lower-level PostgreSQL coverage.

## Decision

Use two accounts and separate Chromium virtual authenticators against
the packaged administration UI. Confirm separate inventories, primary
passkey sign-in followed by MFA, and password sessions whose WebAuthn
choices contain only that account's authenticator.

## Consequences

The report records all seven registration and sign-in operations against
the two-account scenario. Supplying another pending session identifier
does not disclose availability or issue options.
