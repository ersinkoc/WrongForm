# ADR 1201 — Verify live form workspace authorization

Status: Accepted

## Context

The workspace management contract checks inherited grants and their lifecycle. A live form request also needs to enforce the current source workspace and, when moving a form, the destination workspace.

## Decision

Exercise form updates in the existing PostgreSQL workspace contract. Reuse an active viewer session while moving its form's workspace between branches and changing the inherited role grant. Verify metadata updates with the current ETag, a permitted destination, refused sibling and foreign destinations, and immediate loss of editing access after grant revocation. Read the stored form to confirm its final workspace and title.

## Consequences

The integration test establishes the behavior of the workspace and form HTTP routes together. Separate fixtures cover other resource families.
