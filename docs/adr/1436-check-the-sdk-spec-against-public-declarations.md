# ADR 1436 — Check the SDK spec against public declarations

Status: Accepted

## Context

The SDK API report reproduces package declarations. The separate SDK spec can still document outdated registries and setup signatures.

## Decision

Include shared internal declaration files reached by the published entry declarations in the API report. Use the exported package types to render the spec's contribution registration matrix and check the names in its narrative hook table. Read inherited methods through the TypeScript checker. Link to the declaration report for complete context and component signatures.

## Consequences

The existing SDK API check catches a change to either the package report or the checked spec sections. The review runs against the four shipped contexts and can proceed while the parent ecosystem phase is open. Release tagging remains subject to the full SDK review and phase gates.
