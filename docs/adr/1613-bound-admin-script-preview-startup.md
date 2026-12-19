# ADR 1613 — Bound administration preview script startup

Status: Accepted

## Context

The form editor already bounds its startup requests. Full draft preview
and response editing can wait indefinitely for script sources or for
the browser's WebAssembly runtime to initialize.

## Decision

Use the existing editor startup deadline for each script source request
and runtime initialization. Apply it to response editor context and
plugin loads as well. Abort signal-aware requests at the deadline and
ignore late initialization results. Keep the existing reload response
when a draft or published document changes.

## Consequences

The preview offers document recovery. Response editing offers a retry
before it presents fields. A startup failure does not write to the draft
or stored response.
