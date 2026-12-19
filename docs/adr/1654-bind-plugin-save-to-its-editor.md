# ADR 1654 — Bind plugin save to its editor

Status: Accepted

## Context

A plugin secret upload can finish after the operator closes its dialog
and reopens the same plugin. The earlier success currently dismisses the
new editor and discards its unsubmitted inputs.

## Decision

Associate each plugin dialog opening with its own selection. Saving
refreshes the plugin list and closes the editor only while that same
selection is open. Closing a dialog leaves its submitted save to finish
under the existing server write rules.

## Consequences

Reopening the plugin preserves the operator's new edits when an earlier
save completes. The same rule applies to plugin configuration saves.
