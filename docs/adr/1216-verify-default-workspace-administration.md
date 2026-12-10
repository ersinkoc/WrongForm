# ADR 1216 — Verify default workspace administration

Status: Accepted

## Context

A direct workspace grant can allow form operations while management of the workspace and its grants still requires separate permission.

## Decision

Check workspace and grant reads for all five default roles in both synthetic organizations. Use a current owner session to update and revoke a viewer's workspace grant. Verify the effect on form editing through the viewer's original session and keep the other organization independent.

## Consequences

The release evidence covers direct grant visibility and the distinction between managing grants and receiving access through one.
