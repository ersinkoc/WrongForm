# ADR 1051 — Orchestrate a complete offline tenant copy

Status: Accepted

## Context

Staging a tenant database requires several copy operations in dependency order. A prepared copy is ready for subsequent cutover work only after complete comparison with the source.

## Decision

An offline CLI command runs the existing inventory checks and then invokes each copy operation in order. Each operation retains its transaction and replay behavior. Finish with full comparison and report copy and verification counts plus the failing step when a conflict occurs.

## Consequences

An administrator can stage and verify a database with one command. A retry verifies already committed stages and continues from the first unresolved stage. The command keeps current tenant routing in place.
