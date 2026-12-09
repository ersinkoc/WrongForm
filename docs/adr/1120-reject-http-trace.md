# ADR 1120 — Reject HTTP TRACE at the listener

Status: Accepted

## Context

WrongForm exposes HTTP methods through documented application routes. TRACE has no application operation and must be rejected before the Fetch adapter handles the request.

## Decision

Return an empty, non-cacheable 501 response at the Node listener for TRACE. Verify the behavior at the TCP listener and in the packaged Compose deployment.

## Consequences

The listener handles TRACE consistently across deployments. The response carries no reflected request information.
