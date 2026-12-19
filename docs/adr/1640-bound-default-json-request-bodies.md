# ADR 1640 — Bound default JSON request bodies

Status: Accepted

## Context

Core JSON routes usually specify a byte limit. The shared reader has
no byte limit when the route omits it, including schema-based plugin
routes that delegate JSON reading to the server.

## Decision

Use the existing form JSON limit of 1 MiB as the default in the
shared reader. Count bytes while streaming and retain explicit limits.
Reject excess data with the existing HTTP 413 response before parsing
JSON or running schema validation. Keep the existing raw-body contract
for plugin routes without a schema.

## Consequences

Core routes and schema-based plugins use a bounded reader. Routes
that declare their own limit retain their application contract.
