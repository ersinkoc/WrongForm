# ADR 1121 — Verify monitoring visibility in Compose

Status: Accepted

## Context

Public probes serve deployment health checks. The platform health endpoint provides dependency status through an administrator session.

## Decision

Exercise both monitoring views in the packaged installation. Confirm the public readiness body, the default public listener's routing, and the platform response after the administrator has completed MFA.

## Consequences

The deployment smoke test records evidence for the configured visibility of the monitoring and API documentation surfaces.
