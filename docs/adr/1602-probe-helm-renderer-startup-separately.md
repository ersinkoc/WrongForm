# ADR 1602 — Probe Helm renderer startup separately

Status: Accepted

## Context

The renderer opens its HTTP listener after starting sandboxed Chromium.
The Helm liveness probe can restart the container before that listener
opens on a slow node.

## Decision

Use the existing `/healthz` endpoint as the startup probe, with a five-second
interval and twelve attempts. After startup, use the existing readiness and
liveness probes. Keep worker-only ingress and the renderer sandbox settings.

## Consequences

The renderer stays outside service routing until ready. A renderer that
never starts still restarts after the startup window. A renderer that
becomes unhealthy after startup uses the normal liveness window.
