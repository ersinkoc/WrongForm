# ADR 1309 — Report private download storage outages

Status: Accepted

## Context

An authorized private download can reach the application while the configured storage driver is temporarily unreachable. A generic exception from the driver currently appears as an unexpected HTTP error.

## Decision

Translate generic failures while reading storage metadata or opening a private file stream into the existing unavailable-service problem. Preserve explicit application errors and the missing-object response. Apply the same policy to opening a protected file stream. Keep authorization at the existing callers.

## Consequences

Clients receive an uncacheable `503` and can retry when the dependency is available. The response exposes no provider error details. A stream that fails after headers have been sent still fails at the transport boundary.
