# ADR 1585 — Restore document previews on Helm

Status: Proposed

## Context

The Helm chart gives the renderer transport only to workers. The bundled
Chromium provider registers only when it has that transport. The API therefore
cannot render authorized document previews or resolve the provider when
accepting a document request. The Compose application runs both roles
in a single process and can reach the renderer.

ADR 1594 restores queued document requests while retaining worker-only
transport. This decision still covers the synchronous preview path.

## Decision

With explicit approval, permit the API pod of the same Helm release to reach
the configured private renderer on its existing Bearer-authenticated PDF and
raster endpoints. Keep tenant and document authorization before the renderer
call. Leave public ingress, renderer egress and other private targets closed.

If the worker-only network policy is retained, route preview requests
through the worker and keep the API disconnected from the renderer.

## Consequences

The change needs a split API and worker deployment test that renders a
private preview and exercises the normal document queue. The network policy
remains worker-only pending approval.
