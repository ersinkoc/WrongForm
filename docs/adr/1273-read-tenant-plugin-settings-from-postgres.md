# ADR 1273 — Read current tenant plugin settings from PostgreSQL

Status: Accepted

## Context

ADR 0041 retained tenant settings for up to 30 seconds in each process.
A committed update invalidated the writer's copy. Other API replicas or
workers could still use the old settings.

## Decision

Read tenant plugin settings from tenant-scoped PostgreSQL on each access.
Validate the stored overrides against the registered schema, merge them
with platform defaults as before, and return a separate result object.
Keep the kernel's invalidation method for source compatibility.

## Consequences

Every read started after a committed update can see the new settings.
Concurrent reads use separate database snapshots. Platform defaults still
come from installation configuration. This replaces the tenant cache
policy in ADR 0041.
