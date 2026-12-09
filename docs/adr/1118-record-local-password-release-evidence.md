# ADR 1118 — Record local password release evidence

Status: Accepted

## Context

ADR 0951 records the installation owner's choice of a local minimum-length policy. The ASVS 5.0.0 password catalogue checks need a separate release decision.

## Decision

Verify the current password change contract using two long candidate passwords with a common prefix and meaningful surrounding spaces. Record the ASVS catalogue requirements as open under ADR 0951.

## Consequences

The release evidence identifies the password behavior covered by tests and the specific open requirements. The installed password policy remains governed by ADR 0951.
