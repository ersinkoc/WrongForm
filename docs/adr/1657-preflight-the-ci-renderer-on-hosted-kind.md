# ADR 1657 — Preflight the CI renderer on hosted Kind

Status: Accepted

## Context

Chromium sandbox readiness varies across nodes. The Helm upgrade workflow
needs published registry references before it can check its hosted node.
Main CI already retains both tested images.

## Decision

Offer a manual hosted Kind preflight that selects a successful main push
CI run from this repository. Verify and load its image archive and use
the chart and renderer startup check at that candidate commit.
Record the source CI run, candidate, renderer configuration and runner
details. Delete the disposable cluster on exit.

## Consequences

Operators can diagnose the hosted Kubernetes runtime before publishing
images. This evidence covers renderer startup. Full Helm acceptance still
requires the split document journey and the registry-digest upgrade.
