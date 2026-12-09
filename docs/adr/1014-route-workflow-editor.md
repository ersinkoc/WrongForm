# ADR 1014 — Route the workflow editor to the assigned database

Status: Accepted

## Context

Workflow editors operate on the form, workflow drafts, and published versions belonging to a single organization. Those records can reside on a dedicated database.

## Decision

Read and write workflow definitions, form schemas, linked webhooks, and versioned conditions on the database assigned to the organization. Resolve workspace access, plugin availability, roles, member candidates, and the organization time zone on the primary. Keep workflow publication and its event in the same assigned transaction. Simulate against the same content without persisting effects.

## Consequences

The editor uses current definitions and eligible member names after a move. Existing revision checks and replay behavior carry over. An unavailable target fails closed.
