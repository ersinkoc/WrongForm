# ADR 1575 — Verify installed tenant policy predicates

Status: Accepted

## Context

The migration preflight checks forced RLS and the presence of a policy
named `tenant_isolation`. A policy name leaves its read and write scopes
unverified. PostgreSQL can also combine permissive policies.

## Decision

Check installed core policies against the documented tenant scope for both
reads and writes. Include the two scope keys outside `tenant_id`. Require
deny-all access for the platform-only audit check table. Allow the existing
global read policy for system templates when it permits only rows with a
null tenant ID. Report the first affected table on failure.

## Consequences

The preflight verifies the installed core migration catalog without changing
production policies. Managed partitions and application authorization retain
their separate integration tests.
