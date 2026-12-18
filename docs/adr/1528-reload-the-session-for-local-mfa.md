# ADR 1528 — Reload the session for local MFA

Status: Accepted

## Context

Organization verification and renewal can start while a general account
profile is still loaded. If local sign-in issues an MFA-pending cookie,
an in-place route change can leave that prior profile in memory. The
login shell then redirects to the destination before showing MFA.

## Decision

Replace the document when password or passkey sign-in requires MFA.
Keep the validated local destination and organization in the challenge
link. The new login shell reads the session with the new cookies.

## Consequences

The challenge opens without the prior account profile. The existing
cookie, CSRF, challenge and destination authorization checks still apply.
