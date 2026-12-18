# ADR 1589 — Accept JSON-escaped password changes

Status: Accepted

## Context

An account password change accepts two passwords of up to 1,024 Unicode code
points. JSON clients can represent a supplementary code point as two
six-byte escapes. The 16 KiB HTTP limit can reject a valid password pair
before the account policy runs.

## Decision

Use a 32 KiB request body limit for the authenticated password-change route.
Apply the existing password schema, account policy, CSRF check, and rate
limits to the decoded values.

## Consequences

Both UTF-8 literals and JSON-escaped Unicode passwords fit at the supported
password lengths. Oversized bodies and decoded values beyond the password
limit remain rejected.
