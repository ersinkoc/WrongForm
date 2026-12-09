# ADR 1126 — Enforce a floor for new local passwords

Status: Accepted

## Context

The local password policy can currently permit a single character. ASVS 5.0.0 requires at least eight characters for a newly chosen password.

## Decision

Require at least eight Unicode code points when provisioning the first platform administrator or changing a local password. Organization managers can select a higher minimum. Read previously stored organization minimums below eight as eight. Apply the highest effective minimum across active memberships. Keep using the accepted local-only policy.

## Consequences

Existing credentials continue to verify, including short passwords and their hash upgrades. Stored policies can be read without rewriting existing records. No session is invalidated by the rollout.
