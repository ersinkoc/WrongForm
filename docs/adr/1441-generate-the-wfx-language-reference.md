# ADR 1441 — Generate the WFX language reference

Status: Accepted

## Context

The form rules guide links to the WFX specification. Its syntax and function tables need a searchable representation in the documentation site.

## Decision

Extract the grammar, operator precedence, context references, type and limit tables and function signatures from the numbered sections of the WFX specification. Check the function names against the compiled Plugin SDK catalog during the build. Retain the specification wording and localize the surrounding interface.

## Consequences

Changes to WFX syntax and standard functions flow into the static reference. A missing or extra function name fails docs preparation. The browser reads the generated data without loading the engine.
