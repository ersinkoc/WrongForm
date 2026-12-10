# ADR 1219 — Verify default workflow design permissions

Status: Accepted

## Context

Workflow design routes require workspace authority. Existing draft and assigned database tests cover individual design operations.

## Decision

Exercise the design routes for all five default roles in both fixture organizations. Use the installed core workflow step plugin to publish and simulate a manual condition workflow. Check that a later draft change keeps the published definition and that workflow IDs remain scoped to their form and organization.

## Consequences

Release evidence records default-role decisions for workflow design and simulation.
