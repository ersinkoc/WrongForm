# ADR 1040 — Run assigned workflows with primary authority

Status: Accepted

## Context

A workflow job in an assigned database can create tasks and update its response. The assigned database owns work and content, while active roles, members, workspace status, and plugin choices stay on the primary database.

## Decision

A runtime bound to an assigned database verifies its active organization and assignment under a primary row lock. Read work, publications, responses, calendars, and datasets in the assigned transaction. Resolve members, roles, workspace access, and plugin choices from the primary transaction.

## Consequences

An old job becomes inert after a change of assignment. Tasks and outbox events stay in the same transaction as the workflow input and resulting state.
