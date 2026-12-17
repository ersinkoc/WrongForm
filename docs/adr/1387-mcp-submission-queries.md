# ADR 1387 — Read and aggregate responses through MCP

Status: Accepted

## Context

Phase 8 exposes the Phase 3 response query language to tenant API keys. The MCP contract excludes sensitive data irrespective of any additional key scopes.

## Decision

Authorize all three tools with current `submissions:read` in the active workspace. Use the existing inbox query compiler, tenant placement and cursor rules, and the existing aggregate compiler and small-group suppression. Response field aggregation uses the current publication. Record reads use the original publication.

Exclude respondent identity, attachment and event metadata from MCP results. Allow only the visible catalog for filters, sorting and preview columns. Suppress keys marked sensitive in any publication, including their repeat-count aliases. When a historical repeat key is reused by a scalar field, exclude the scalar from list queries to prevent projecting an old nested object.

Single response reads return only plain answers permitted by the original schema. The same historical sensitivity exclusions apply inside repeats. MCP never decrypts protected answers, even for an API key that could read them through REST.

## Consequences

Responses and aggregates follow existing query limits. Unavailable fields produce ordinary query validation errors, and sensitive values and raw respondent metadata stay outside MCP output and audit data.
