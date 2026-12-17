# ADR 1384 — Read form drafts and published schemas through MCP

Status: Accepted

## Context

MCP clients need a readable description for editing proposals and a structured form snapshot for other integrations. The same tenant key must authorize direct resource reads and tool calls.

## Decision

`get_form` defaults to the current draft. It takes an optional positive published version and optionally includes the schema alongside the existing builder description. A draft includes its revision. A published snapshot identifies the exact immutable version.

Both operations require current `forms:read` under the form's active workspace and route content to the tenant's configured database. The list advertises draft resources and current publications on the normal forms cursor. Templates describe draft and numbered-version addresses. Missing, inaccessible and cross-tenant snapshots are indistinguishable.

Remove nodes marked sensitive, including their props and default expressions, before producing the description or serializing the schema. Remove references to these nodes from page and container child lists. Mark the result as redacted when a node was removed. The redacted schema is a read-only projection of authoring data.

## Consequences

Tools and resources use the same projection. Clients must use the dedicated form editing tools to validate and apply changes. Resource replies remain private with a zero cache lifetime. The audit ledger records API-key attribution without including the returned snapshot.
