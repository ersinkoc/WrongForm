# ADR 1026 — Use form page workspace evidence

Status: Accepted

## Context

A filtered form page separately queries the workspace before querying forms. The page already joins each form to an active workspace.

## Decision

Check workspace permission before querying the page. A row returned from the primary proves the selected workspace is active. Check the workspace directly when the page is empty, and check the primary before reading dedicated content.

Measure the same 300 ms HTTP budget in a single-worker CI step with a real PostgreSQL server.

## Consequences

Nonempty filtered pages on the primary use one content query. Missing and archived workspaces still return 404, while a valid filter without results returns an empty page.
