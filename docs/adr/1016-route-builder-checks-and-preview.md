# ADR 1016 — Route builder checks and script preview

Status: Accepted

## Context

Builder checks and preview need the current saved draft. The response editor needs the script revisions pinned to the original published form. Both may reside on a dedicated database.

## Decision

Read tenant blocks, draft checks, preview sources, and original response script locks from the assigned database. Resolve organization membership, workspace access, and enabled plugins on the primary. Keep same-origin enforcement, revision checks, and per-document WebAssembly eligibility.

## Consequences

The registry lists metadata and the diagnostic endpoint returns findings. Eligible preview and edit routes deliver only the scripts used by the selected form or response. An unavailable target cannot grant script execution.
