# ADR 1506 — Isolate the respondent SDK entry

Status: Accepted

## Context

The public runtime imports the SDK root, which also loads management-only
client definitions and schema initialization.

## Decision

Build a respondent SDK entry for the public runtime. Keep the existing root
exports as aliases to the same respondent implementation and error class.
Keep validation, credential handling and media transport in shared modules.

## Consequences

The runtime builds without the management client entry. Other SDK callers
retain their imports and request behavior. Measure the complete shipped
runtime JavaScript and run the packaged mobile journey.
