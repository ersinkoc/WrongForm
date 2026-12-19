# ADR 1635 — Enforce the host code evaluation boundary

Status: Accepted

## Context

WrongForm evaluates WFX through its expression engine. Tenant scripts run
in a guest QuickJS-WASM context. The workspace already restricts dynamic
execution in application code.

## Decision

Enforce the existing boundary with the shared lint configuration. Check
direct host evaluation functions, source strings passed to timers, and
direct imports of the Node VM module. Exercise the lint rules on source
text and keep the existing Node and Chromium tests for guest execution.

## Consequences

The normal verification command rejects direct host execution APIs while
the QuickJS guest continues to run through its existing adapter.
