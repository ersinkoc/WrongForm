# ADR 1585 — Restore document previews on Helm

Status: Accepted

## Context

The Helm chart gives the renderer transport only to workers. The bundled
Chromium provider registers only when it has that transport. The API therefore
cannot render authorized document previews or resolve the provider when
accepting a document request. The Compose application runs both roles
in a single process and can reach the renderer.

ADR 1594 restores queued document requests while retaining worker-only
transport. This decision still covers the synchronous preview path.

## Decision

Route previews through the existing worker. Authorize the request and prepare
the print input in the API. Pass encrypted input and output through an expiring
request in the tenant's content database. The worker discovers queued requests
by tenant and opaque request ID, then claims and decrypts one under tenant scope.
Resolve the enabled renderer in the worker.
The API waits for the private result and removes the transient request on exit.
The worker clears expired requests. Installation backups omit these rows.

## Consequences

The Helm renderer connection remains worker-only. Compose can continue to
render locally. Split deployment acceptance exercises private previews and the
normal document queue with the same renderer.
