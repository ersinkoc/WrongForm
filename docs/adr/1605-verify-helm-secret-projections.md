# ADR 1605 — Verify Helm Secret projections

Status: Accepted

## Context

The Helm upgrade rehearsal checks workload readiness and session continuity.
The deployment also needs evidence that replacement pods receive only the
Secret files assigned to their roles.

## Decision

Check the installed Pod specs before and after the rehearsal rollout.
Require installation files on the API and worker, and the renderer token
on the worker and renderer when the renderer is enabled. Check the
read-only mounts, projected file names and modes. Reject additional
Secret sources and service-account token mounts on the release pods.

## Consequences

The rehearsal verifies declarations from Kubernetes. It reads no Secret
values. External secret stores and operator-specific chart settings need
their own evidence.
