# ADR 1077 — Run inbox actions for assigned responses

Status: Accepted

## Context

Inbox actions are offered by enabled plugins and receive the response IDs chosen by an authorized editor.

## Decision

Resolve the action, its permission, and the active workspace on primary. Check that the selected responses belong to the form in its current content database. Invoke the existing plugin handler with those same IDs and validated parameters after releasing the read transaction.

## Consequences

The action catalog and execution use the same assignment and permissions. A response found only in a retained copy cannot enter a current selection.
