# ADR 1481 — Record the cryptographic key inventory

Status: Accepted

## Context

The release evidence covers response encryption and several authentication
protocols individually. Operators need one place to trace installed key
material, its purpose and the available lifecycle procedures.

## Decision

Keep the bundled key inventory in `docs/security/cryptography.md`. Link
each purpose to the implementation or protocol evidence, and review it
when a bundled release changes keys, algorithms, purposes or trust anchors.
Record deployment-dependent and unsupported ASVS requirements explicitly.
Pin the existing opaque token and session CSRF format with a fixed test vector.

## Consequences

Operators can distinguish the installation recovery material, rotating
organization keys, and provider credentials. The release evidence can track
unsupported or unverified deployment properties without changing protocols.
