# ADR 1494 — Bound concurrent AI provider attempts

Status: Accepted

## Context

Monthly token accounting covers each provider attempt. A burst can still
start many attempts at once across API replicas and background workers.

## Decision

Admit up to four provider attempts per organization. Serialize admission on
the primary using a tenant transaction lock and count reserved attempt rows
younger than ten minutes. Apply this guard before metering and independently
of plan or provider key. Refuse an excess attempt with `ai.busy`.

Give provider attempts a four-minute deadline and propagate cancellations.
Settlement releases capacity. Old reservations stop counting toward admission
after ten minutes while their usage records remain available.

## Consequences

The limit is shared across features and worker placements using the gateway.
It covers provider generation attempts. Model discovery and deployment-wide
saturation still need separate evidence.
