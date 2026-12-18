# ADR 1470 — Retain runtime and submission performance evidence

Status: Accepted

## Context

CI measures the production runtime's mobile Lighthouse LCP and gzip budget and separately measures 100-field submission latency. Release reviewers need the observations for the exact candidate and CI run.

## Decision

Keep the existing fixtures, runner isolation and thresholds. Allow each test to write its observations to a JSON report. Retain the three LCP samples, the runtime gzip total, the twelve submission samples, and the calculated median or nearest-rank P95. Include the commit and run identifiers in CI and publish each report as a workflow artifact.

## Consequences

Reviewers can download and recompute the measurements, including over-budget observations when recorded. The quality checklist still covers the other performance, accessibility, localization and capacity evidence.
