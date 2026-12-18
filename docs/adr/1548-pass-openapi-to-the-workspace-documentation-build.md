# ADR 1548 — Pass OpenAPI to the workspace documentation build

Status: Accepted

## Context

The documentation generator reads a packaged OpenAPI document from a file specified by the caller. A workspace build can filter out that environment variable. The contract can also change while remaining at the same path outside the repository.

## Decision

Pass `WRONGFORM_DOCS_OPENAPI` through to the documentation build task. Disable caching for that task so it reads the current contract and specifications on each build. Dependency tasks retain their existing cache behavior.

## Consequences

The workspace build can produce the same downloadable contract as the direct documentation build. Builds without a contract still generate the guides and other references.
