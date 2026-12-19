# ADR 1645 — Wait for the renderer before Helm document probes

Status: Accepted

## Context

The upgrade probe triggers document requests after the API and worker roll out. The renderer's own Chromium and Poppler checks can still be running. A request can then fail before the candidate's renderer is ready.

## Decision

End the API availability sampling with its existing rollout checks. Release the document requests separately, after waiting for the renderer rollout within a 75-second budget. On timeout, print only recognized fixed startup messages from current and previous renderer containers. Run both document requests for diagnosis as specified in ADR 1596.

## Consequences

The renderer must start within the budget and the two document flows must pass before the rehearsal can emit release evidence. No chart policy changes are needed.
