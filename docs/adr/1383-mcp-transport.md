# ADR 1383 — MCP Streamable HTTP and form discovery

Status: Accepted

## Context

Phase 8 exposes organization tools over MCP. The existing tenant authenticator, form service and audit ledger already enforce the authoritative policy.

## Decision

Use the platform Web APIs and vld for the JSON-RPC endpoint in the built-in `mcp` plugin. Support stateless Streamable HTTP for 2026-07-28 and 2025-11-25. For the latter, negotiate 2025-06-18 and 2025-03-26 as well. Use bounded UTF-8 JSON requests, JSON responses and single-message POSTs. Legacy GET and DELETE return 405.

The host requires a tenant API key on every request, verifies current permissions and plugin enablement, and audits authenticated calls as `mcp.request` with `via: mcp`. The plugin receives a bounded JSON reader and permitted host operations. It receives neither credentials nor a data-store connection. An Origin, if present, must equal the public installation origin.

`list_forms` uses the REST listing policy and returns paginated metadata without form schemas or submitted values. It requires the current `forms:read` scope both for listing and invocation.

## Consequences

The first tool can be used without a persistent MCP session or an outbound provider. Authoring, resources, submitted data, workflow and documents are separate acceptance tasks.
