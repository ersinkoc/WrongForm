# ADR 1595 — Queue PDF digitization from the split API

Status: Accepted

## Context

PDF digitization already rasterizes its private source in a worker. The
API admission check currently expects a local rasterizer. Helm attaches
the private renderer transport to the worker deployment.

## Decision

Reuse the declared worker capability from ADR 1594 for PDF digitization.
Check that the bundled provider is active and current for the tenant.
When using local transport, require a registered rasterizer. The worker
continues to resolve and call its own tenant-scoped rasterizer.

## Consequences

The API can enqueue a clean, authorized PDF without a renderer secret.
The regular source, job ownership, permission and idempotency checks
continue to cover PDF jobs. Image and DOCX admission is independent.
