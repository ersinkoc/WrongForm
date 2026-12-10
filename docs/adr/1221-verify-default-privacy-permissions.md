# ADR 1221 — Verify default data protection permissions

Status: Accepted

## Context

Personal data requests, legal holds and retention settings have distinct organization permissions. The domain tests cover their individual workflows.

## Decision

Verify the shipped roles in two organizations with isolated PostgreSQL records and private archive fixtures. Check both retention permissions and data protection permissions. Exercise approval only with an empty synthetic erasure scope.

## Consequences

The security report records which data protection operations were verified across every default role and both organizations.
