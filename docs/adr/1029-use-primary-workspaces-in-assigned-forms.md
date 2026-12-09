# ADR 1029 — Use primary workspaces in assigned forms

Status: Accepted

## Context

The primary database owns workspaces and grants. An organization can create workspaces after its forms have moved to a dedicated database.

## Decision

Read workspace selectors from the primary. Before creating, duplicating, or moving a form, lock the active canonical workspace and copy any missing workspace references and ancestors in the assigned content transaction. Check the assigned database for active forms before archiving a canonical workspace.

## Consequences

New workspaces work in the editor as soon as the primary accepts them. The canonical workspace lock serializes form placement with workspace archival.
