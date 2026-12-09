# ADR 1114 — Verify partition row isolation

Status: Accepted

## Context

The PostgreSQL migration preflight checks forced row isolation on tenant tables. Monthly partitions depend on isolation at the parent and restricted direct access to every child.

## Decision

Include partition parents in the catalog policy check. In the managed-partition integration test, require the forced tenant policy on every child and verify that the application role has no direct table privileges.

## Consequences

The database checks provide evidence for both reads through the parent and the direct privilege boundary on attached partitions.
