# ADR 1117 — Verify HTTP error redaction

Status: Accepted

## Context

The HTTP router returns a generic problem body for server errors. Health endpoints expose a separate readiness contract.

## Decision

Exercise both a rejected handler with a nested exception and a typed dependency failure in the HTTP router. Compare the entire problem body with the documented fields and verify cache prevention and request correlation.

## Consequences

The HTTP regression test protects the boundary between internal diagnostics and client-visible responses. Readiness failures continue to use their existing status contract.
