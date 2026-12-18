# ADR 1583 — Prove generated Compose database credentials

Status: Accepted

## Context

The Compose smoke test compares installation files before and after container
recreation. It does not open PostgreSQL connections with each stored
credential or confirm the credentials are distinct.

## Decision

Check the three Compose database connections from the packaged application.
Validate the generated password format, distinct values and expected PostgreSQL
roles before and after recreating containers on the same volumes. Emit only
fixed diagnostics. Keep the existing private file fingerprint comparison.

## Consequences

The smoke test covers the bundled installation and its two runtime roles.
Credentials configured by operators for external services remain separately
assessed.
