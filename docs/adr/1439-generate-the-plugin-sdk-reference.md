# ADR 1439 — Generate the plugin SDK reference

Status: Accepted

## Context

The SDK API report preserves the built declaration files. Finding an exported type requires tracing aliases across entry, shared and dependency declarations.

## Decision

Resolve the exports of both packaged SDK entry points with the TypeScript compiler. Group exports that share both a public name and a declaration. Preserve aliases as searchable public names, show the available imports and declaration text, and assign a direct link to each entry. Emit the catalog as a static docs asset.

## Consequences

The reference covers the shipped contract and retains the compiler's declaration wording. The generator runs only during docs preparation. No TypeScript compiler is loaded by the browser.
