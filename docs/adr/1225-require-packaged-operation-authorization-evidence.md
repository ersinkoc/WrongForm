# ADR 1225 — Require packaged operation authorization evidence

Status: Accepted

## Context

The packaged OpenAPI report associates each operation with specific passing tests. A new operation can currently appear without a mapping while required CI remains green.

## Decision

Publish the diagnostic report before enforcing complete operation mapping. Fail the required CI job when a packaged operation lacks a passing case. List the operation ID, method and path in the failure. Keep the report command usable for examining incomplete coverage.

## Consequences

The check prevents packaged operations from silently losing evidence. The Phase 7 role and organization matrix remains an independent release criterion.
