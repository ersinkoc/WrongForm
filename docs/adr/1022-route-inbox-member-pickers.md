# ADR 1022 — Route inbox member pickers

Status: Accepted

## Context

The form and response determine the workspace for assignment and note mentions. Member accounts and permissions remain on the primary.

## Decision

Find the form or response on the assigned database. Verify the workspace and search active members with response access on the primary. Keep the existing assignment and mention permission checks.

## Consequences

Member suggestions use the live response workspace when the organization has a dedicated database. Archived workspaces and responses outside the allowed scope remain unavailable.
