# ADR 1001 — Route published link reads

Status: Accepted

## Context

A published route must open the active form and link from the same database. During a move, the retained source can have an earlier slug, link status, or form version.

## Decision

For a public path, resolve the organization by its canonical slug on the primary and resolve the public link by its slug on the assigned database. Keep the existing primary lookup for legacy token links and verify the same token digest on the assigned database. Read published script pins through the same tenant router.

## Consequences

Closed and unknown links retain their existing responses. Unavailable targets return a service-unavailable error. The path and token formats continue to work. Session creation and the durable locator for newly issued token links follow in subsequent tasks.
