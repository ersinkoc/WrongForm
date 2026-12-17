# ADR 1386 — Confirm MCP form edits at an exact revision

Status: Accepted

## Context

MCP clients need to preview a group of form operations and commit exactly that group after review. The draft service already supports exact revisions, tenant-scoped persistence and replay receipts.

## Decision

`propose_form_changes` validates the supplied operations against the saved revision without writing. It returns a redacted diff and a confirmation signed by the installation. The confirmation expires after 30 minutes and binds the API key, tenant, form, revision, transaction identifier and canonical hash of operations and label.

`apply_form_changes` receives the original operations and the confirmation. It requires the same API key and current edit permission. The normal draft transaction applies them in exact mode with `source: mcp`, rejects race or hook changes, and writes the usual idempotent receipt. The response exposes only revision and count.

Preview and commit enforce the same validation, including protection against reclassifying a sensitive node as ordinary. The diff omits sensitive nodes from both sides. Published-version restoration uses its dedicated operation.

## Consequences

Clients can retry the identical confirmation and idempotency key before expiry. An intervening save or a changed operation requires a new preview. Confirmation contents contain identifiers and hashes rather than form fields or operation payloads.
