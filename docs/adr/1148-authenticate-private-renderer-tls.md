# ADR 1148 — Authenticate private renderer TLS

Status: Accepted

## Context

The worker can use a private HTTPS renderer, but the bundled service listens over HTTP and has no renderer-specific CA option.

## Decision

Support an operator-provided PEM certificate and key on the renderer listener. Support an absolute PEM CA file scoped to the worker's existing renderer origin. Check the original TLS hostname and keep the private address validation, pinned connection, Bearer proof and permitted endpoint pair. The opt-in Compose overlay mounts a certificate for `renderer`, a protected key and the CA bundle.

## Consequences

The bundled renderer link can use authenticated HTTPS without adding its CA to other outbound connections. Production operators rotate the files and restart the services. The existing base Compose renderer configuration remains available.
