# ADR 1526 — Conceal the editor during sign-out

Status: Accepted

## Context

After an editor user confirms sign-out, the request can remain pending
or fail. The editor previously remained visible behind the dialog.

## Decision

Hide the editor viewport once the user confirms. Keep it mounted so
local draft state survives. Keep it hidden while showing a failed
request, with retry or cancel available. Cancel returns to the editor.
Successful sign-out follows the existing navigation and other-tab
notification.

## Consequences

The pending and failed states do not expose the editor viewport.
An unconfirmed result does not cause loss of unsaved local edits.
