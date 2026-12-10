# ADR 1254 — Verify respondent contact and recovery

Status: Accepted

## Context

Contact verification and draft continuation use separate proofs with
different receivers and effects.

## Decision

Exercise the five operations with two organizations and recorded local
deliveries. A verification code changes only its issuing session.
Refreshing an expired continuation sends a new authorization to the
original recipient. Redeeming it opens only its draft and rotates only
its session credential.

## Consequences

The OpenAPI report records separate contact and recovery boundaries
without requiring a network delivery provider.
