# ADR 1471 — Retain the 500-field engine timing samples

Status: Accepted

## Context

The form-engine timing test checks creation and incremental evaluation in Node.js and Chromium. Its measured values are unavailable after a passing CI run.

## Decision

Attach the raw samples, medians, thresholds and project identity to the existing test's Vitest metadata. Capture that timing invocation during main CI verification and upload a small JSON report containing both projects, their results, and the commit and run identifiers.

## Consequences

Reviewers can recompute the measurements without running an additional benchmark. Test-time metadata leaves the engine's shipped code independent of Node.js and browser APIs.
