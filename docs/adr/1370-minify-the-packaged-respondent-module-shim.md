# ADR 1370 — Minify the packaged respondent module shim

Status: Accepted

## Context

The packaged form analytics collector uses more space than the remaining runtime gzip budget. The browser compatibility shim ships as an unminified asset and contributes to the same budget.

## Decision

Use Vite's existing minifier for the pinned JavaScript shim during packaging. Give the compression pass the same browser targets as the respondent application. Keep the upstream license file in the distribution and compute the import map integrity from the emitted bytes.

## Consequences

The native import map and shim loading paths retain their existing selection rules. The production fixture verifies shim loading, integrity enforcement, form submission, and the total gzip budget. Changes to Vite runtime packaging also trigger the existing native iOS baseline.
