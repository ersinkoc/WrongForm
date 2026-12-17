# ADR 1437 — Prepare versioned SDK package archives

Status: Accepted

## Context

The SDK's shipped declarations and runtime import the schema and engine packages. A pack of the development workspace resolves those dependencies to private 0.0.0 versions.

## Decision

Stage the three compiled packages together with one release version. Use exact dependency versions within the release set and preserve the existing registry dependencies. Pack the staged manifests and validate the tarballs in an isolated consumer before retaining them as release artifacts. Keep npm publication under the Phase 8 release gates.

## Consequences

The workspace manifests stay private during development. CI can validate a versioned candidate without publishing it. The published SDK defines its compatibility policy at its two supported entry points.
