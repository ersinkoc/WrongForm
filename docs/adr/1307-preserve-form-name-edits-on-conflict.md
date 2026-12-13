# ADR 1307 — Preserve form name edits when versions conflict

Status: Accepted

## Context

When a stale form rename is rejected, reloading the current name closes the editor and drops the typed name. Canceling and reopening the editor can also leave the old error visible.

## Decision

Keep the rename form mounted while it fetches current metadata. Show the saved name and preserve the typed name for review. A subsequent explicit Save uses the refreshed ETag. Cancel discards the local edit and its error state.

## Consequences

Users can compare the saved name with their edit and decide whether to save. A failed refresh leaves the name available to retry. The server continues to check access and the ETag for each write.
