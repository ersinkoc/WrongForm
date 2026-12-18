# ADR 1518 — Check capacity evidence in release readiness

Status: Accepted

## Context

The capacity workflow retains raw measurements, but the release workflow
cannot check them alongside the other candidate evidence.

## Decision

Accept an explicit Installation capacity run ID. Read the run from the
same repository and require a successful manual run on main. Check the
raw report against the selected candidate using the existing verifier.
Report a smoke result as partial. Only a passing full run satisfies the
automated capacity gate.

## Consequences

The candidate report distinguishes the source and CI checks from the
automated acceptance result. Manual acceptance and publication checks
remain in the release checklist.
