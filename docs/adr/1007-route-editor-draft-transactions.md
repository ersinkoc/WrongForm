# ADR 1007 — Route editor draft transactions

Status: Accepted

## Context

The editor reads the draft, history, and published versions from the assigned database. Saving a group of operations or restoring a version must use that same draft.

## Decision

Resolve the actor, active workspace, and enabled plugins on the primary. Lock the assigned form while validating and applying operations. Keep its saved snapshot, operation history, replay result, and restore event in the assigned database transaction.

## Consequences

Retry returns the recorded receipt. An unavailable target cannot move a draft write back to the source. Shared organizations retain the current editor contract.
