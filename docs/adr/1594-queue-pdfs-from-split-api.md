# ADR 1594 — Queue PDFs from the split API

Status: Accepted

## Context

Helm configures private renderer transport only in the worker. The API
checks its own renderer registry before accepting work for that worker.
This prevents PDF creation even when the worker is configured to render.

## Decision

When Helm enables the renderer, it sets an API-only deployment flag for
queued PDF rendering. An API without local transport may use the existing
queue when this flag is set and the current Chromium provider plugin is
effective for the organization. Keep authorization, storage and worker
checks on all producers. Use the same rule for generation availability.

## Consequences

The API receives neither the renderer connection nor its token. Jobs use
the existing tenant queue and publication transaction. Synchronous
previews are still tracked by ADR 1585.
