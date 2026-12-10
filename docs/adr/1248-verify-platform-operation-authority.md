# ADR 1248 — Verify platform operation authority

Status: Accepted

## Context

Platform routes use an independent authorization gate. Membership in an
organization, including its owner role, does not confer platform authority.

## Decision

Check the 19 packaged platform operations with all five default roles in
two organizations and with anonymous and platform sessions. A platform
administrator with verified MFA can read across organizations even with an
active organization selected. Writes still require session-bound CSRF.

## Consequences

The shared gate has evidence for every platform operation, alongside the
existing feature tests for successful platform writes.
