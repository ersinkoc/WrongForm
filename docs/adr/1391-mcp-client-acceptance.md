# ADR 1391 — Verify MCP authoring with external clients

Status: Accepted

## Context

Phase 8 requires an end-to-end authoring and response journey using Claude and another MCP client. Protocol-only tests do not exercise persistence, publication, public submission, or protection of sensitive answers.

## Decision

Run the same journey against the actual MCP and public respondent routes with Claude Code and the official TypeScript MCP SDK. Use a disposable PostgreSQL database, an ephemeral tenant API key, a loopback listener, and a deterministic Builder AI provider.

Each client creates a draft from a description, reviews and applies a label change, publishes, and queries the resulting response. The fixture submits the response through the public runtime and verifies the encrypted answer in storage. Inspect all MCP results for the sensitive field and answer canaries.

MCP and OpenAPI use the same JSON Schema 2020-12 normalization. Convert legacy tuple keywords to `prefixItems` and preserve recursive schema references. Claude Code rejected the previous query and aggregate tool schemas because they contained array-valued `items`.

## Consequences

Acceptance passed with Claude Code 2.1.351 and TypeScript MCP SDK 1.32.2. The external-client test is opt-in and adds no runtime dependencies.

## Reproduce

Build the workspace and start the PostgreSQL test service. Use a signed-in Claude Code CLI. Install the reference SDK in a temporary directory outside the workspace.

```bash
mcp_sdk_dir="$(mktemp -d)"
npm install --prefix "$mcp_sdk_dir" --save-exact @modelcontextprotocol/sdk@1.32.2
WRONGFORM_DATABASE_TESTS=1 WRONGFORM_MCP_CLAUDE=1 WRONGFORM_MCP_SDK_DIRECTORY="$mcp_sdk_dir" \
  pnpm exec vitest run --project node packages/postgres/src/mcp.integration.test.ts -t 'runs the MCP authoring'
```
