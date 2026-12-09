# ADR 1139 — Require recent authentication to close account sessions

Status: Accepted

## Context

Closing another device or signing out everywhere affects access to the account. The existing session list and ordinary sign-out have different requirements.

## Decision

For general management sessions, use the ten-minute verification window from ADR 1130 for remote session revocation. A password, email link, passkey or completed local second factor establishes recency. Verify the current token and CSRF proof, lock the account, and measure recency using the database clock.

Allow a general session to end all its active sessions, including itself, in one transaction. Audit the number ended and clear the browser cookies after success. An older session can open sign-in with Account security as the return target. Email sign-in retains its existing landing page. In either case, the user confirms the action from Account security.

## Consequences

Ordinary sign-out remains available at any session age. Organization-provider sessions retain their existing scoped single-session action while provider reauthentication is implemented separately.
