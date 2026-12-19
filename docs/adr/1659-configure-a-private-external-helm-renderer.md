# ADR 1659 — Configure a private external Helm renderer

Status: Accepted under ADR 0477

## Context

Chromium cannot start under the restricted Pod profile on the current
Kind nodes. Operators can run the renderer on a dedicated host that
supports its sandbox. The worker already has an approved transport
for one installation-controlled private HTTPS renderer.

## Decision

Offer an opt-in Helm mode for one private IPv4 address and TCP port.
Require API and worker egress policies and mount the existing renderer token
and an operator-provided CA only in the worker. Validate the server
certificate against the configured IP. Add the exact address and port
to worker egress. The API receives the existing PDF queue flag.

## Consequences

Use the bundled renderer or the external renderer for a release.
The external mode relies on a Kubernetes network plugin that enforces
NetworkPolicy. Synchronous previews remain tracked by ADR 1585.
