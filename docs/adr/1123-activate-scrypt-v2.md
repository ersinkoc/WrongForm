# ADR 1123 — Activate scrypt v2 writes

Status: Accepted

## Context

The reader rollout supports both local credential formats. Its image is the minimum rollback baseline for installations that begin writing v2.

## Decision

Write new hashes as v2. After successful verification of v1, derive a v2 hash with a fresh salt and replace the old value only while it is still current. When a concurrent write wins, verify against that credential. Use bounded comparable derivation work for v1, v2 and absent hashes during the transition.

## Consequences

The password and existing sessions retain their meaning. A concurrent password change takes precedence over a rehash. Upgrade and rollback use images that can both read v2.
