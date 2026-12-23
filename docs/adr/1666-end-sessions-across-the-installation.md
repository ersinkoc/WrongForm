# ADR 1666 — End sessions across the installation

Status: Accepted

## Context

ADR 1142 lets an organization owner close member sessions in one organization. ASVS 7.4.5 also requires an administrator to end the sessions of one user or of all users. The project owner approved this for 1.0 in ADR 1663.

## Decision

Add one platform operation that takes an exact account email or every account. It requires a platform administrator with a verified second factor and a sign-in or second factor from the last ten minutes.

Close all unexpired management sessions in scope, including sessions waiting for a second factor. Keep the administrator's current session so they can continue. Write one platform audit entry in the same transaction, with the number closed, even when it is zero.

Take an installation lock first, then the administrator's account and session, then the affected accounts in ID order. Competing administrators run one after another, and a sign-in already in progress commits before its session is closed.

## Consequences

People can sign in again with valid credentials. API keys, respondent sessions and outstanding sign-in links are unchanged; disable a compromised account or rotate its credentials separately. If two administrators close every session at once, the second is signed out.
