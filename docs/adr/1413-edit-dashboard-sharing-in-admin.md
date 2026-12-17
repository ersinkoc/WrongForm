# ADR 1413 — Edit dashboard sharing in Admin

Status: Accepted

## Context

Dashboard owners need an accessible way to pick sharing targets without managing roles or workspaces.

## Decision

Add a dashboard directory and owner settings in Admin. Use the dashboard's existing definition and ETag when applying changes. A dashboard-specific paginated picker uses the same primary authority and session permission as dashboard creation and exposes only active role keys and names or active workspace IDs and names. New dashboards start private. A stale write preserves the owner's unsaved input until they explicitly reload.

## Consequences

Managers can follow links to dashboards shared with them. Owner settings preserve the grid and widget definitions. Grid editing and live widget queries have separate tasks.
