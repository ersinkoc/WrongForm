# ADR 1389 — Queue response PDFs through MCP

Status: Accepted

## Context

Phase 8 exposes PDF generation to MCP. REST already authorizes access to the response and its template, queues work in the assigned database, and tracks jobs by the requesting identity.

## Decision

Expose `generate_document` for installations with private storage and a writable tenant route. Require current `submissions:read`, `documents:read`, and `documents:generate` and apply the existing document-generation rate limit shared with REST.

Accept the response ID, optional template ID, and an idempotency key. Use the same template resolution, provider checks, transaction, and creation replay record as REST. Return the queued job ID and status. The caller can check the job through the existing authenticated REST endpoint.

## Consequences

The API key is the recorded requester. The tool only returns job metadata. Document bytes, signed links, and response values stay within the existing authenticated document paths.
