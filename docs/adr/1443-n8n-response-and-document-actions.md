# ADR 1443 — n8n response and document actions

Durum: Kabul edildi

## Context

Phase 8 calls for a separately installable n8n package. Response reads, metadata
updates and document jobs already support organization API keys. Workflow
decisions require an assigned member and current session.

## Decision

Use an n8n credential for the installation origin and organization API key.
Use HTTPS or HTTP on loopback and disable redirects. Call the existing REST
routes with their usual permission checks. Emit one object per input, preserving
the list cursor and surfacing the response ETag as `revisionTag`. Send that tag
with metadata updates and pass through the optional PDF idempotency key.
Keep workflow decisions and webhook registration in P8-T11.

Build synchronous ESM for the Node 24+ n8n loader. Use the host’s workflow types
at build time and ship no n8n implementation or runtime dependency. Explicitly
deny the native install scripts pulled in by the host type dependency.

## Consequences

The action package installs independently of the WrongForm workspace. Server
scopes, response redaction and document job semantics remain authoritative.
