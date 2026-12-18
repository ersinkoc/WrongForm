# ADR 1517 — Isolate password change test cases

Status: Accepted

## Context

The source CI job hit the default five-second test timeout while a
single password-change unit test ran several real scrypt derivations.

## Decision

Generate one real fixture hash for the password-change suite. Give each
rejection and successful outcome an independent session and mock
database, and keep the real password verifier and writer in each path.

## Consequences

The default test timeout and production password settings stay in place.
CI can identify the exact proof, policy, or persistence case that fails.
