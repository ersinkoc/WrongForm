# ADR 1638 — Enforce type-safe equality in application code

Status: Accepted

## Context

TypeScript strict mode permits JavaScript's coercive equality operators.
The ASVS review needs evidence for the application comparison policy,
the HTTP request type boundary, and the WFX comparison semantics.

## Decision

Require strict equality in the shared lint configuration. Allow
comparisons to the literal null for the existing combined null and
undefined checks. Exercise the core JSON route validator with typed
booleans and numbers, and retain the WFX comparison tests in Node and
Chromium.

## Consequences

The lint rule applies to first-party JavaScript and TypeScript. Review
of explicit conversions, ordered comparisons at other boundaries and
independently installed plugins remains open.
