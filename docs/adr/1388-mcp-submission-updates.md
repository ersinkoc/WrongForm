# ADR 1388 — Update response metadata and add team notes through MCP

Status: Accepted

## Context

Phase 8 allows tenant API keys to manage response status, tags, assignments, and team notes. The inbox already enforces revision checks, workspace permissions, and replay policies.

## Decision

Expose `update_submission` with two explicit actions. The metadata action takes a revision tag from `get_submission` and a patch for status, tags, or assignee. Use the same row lock, validators, revision tag, and event writer as REST. Return the updated metadata and revision tag.

The note action additionally requires `submissions:comment`. It accepts plain text and an idempotency key and uses the existing note writer. It returns the note ID and time. The replay scope is the response, the normalized input, and the calling API key. Notes and metadata are independent actions.

Both actions require current `submissions:edit`, use the assigned target when present, and retain API key attribution. Submitted values, respondent identity, stored note text, and private response metadata stay outside tool results.

## Consequences

Concurrent metadata updates cannot overwrite a newer revision. A retried note does not create another timeline entry. Tools are available only when response storage is writable through the managed tenant route.
