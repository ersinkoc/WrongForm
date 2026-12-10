# ADR 1263 — Verify email sign-in across organization accounts

Status: Accepted

## Context

Email sign-in supports a current fragment-based path and a legacy
address. Successful confirmation opens a session for the recipient.

## Decision

Use independent browser contexts for two ordinary accounts with different
organization memberships and retain the platform MFA scenario. Confirm
both email transports and verify that the resulting sessions can select
their own organizations only.

## Consequences

The six email operations gain two-account evidence. The test also checks
the profile, membership switch and resulting audit records.
