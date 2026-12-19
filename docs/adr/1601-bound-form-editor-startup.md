# ADR 1601 — Bound form editor startup

Status: Accepted

## Context

The form editor provides recovery when a request fails. An editor chunk
or startup request that never settles leaves the loading view open.

## Decision

Give each editor startup step 15 seconds. Apply the limit to the editor
and preview chunks, form metadata and catalogue, plugin registration,
and draft reads. Cancel signal-aware requests at the deadline and use
the current recovery screen for the affected step. Ignore a late result
from an import or plugin setup that cannot be cancelled.

## Consequences

Reopening uses a fresh document and the saved draft through the existing
recovery action. Leaving the view cancels active startup requests.
