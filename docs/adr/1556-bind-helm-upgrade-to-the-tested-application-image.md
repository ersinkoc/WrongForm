# ADR 1556 — Bind Helm upgrade evidence to the tested application image

Status: Accepted

## Context

The Helm rehearsal verifies the selected registry digest and source revision.
A second build of that revision can still produce a different application
image than the one exercised by candidate CI.

## Decision

Compare the candidate image configuration digest from the raw Helm report
with the application configuration digest verified in the candidate's CI
archive evidence. Use the configuration digest because CI and the registry
can identify the same image through different descriptors. Require the
verified CI archive for this comparison and report both digests on mismatch.

## Consequences

Release operators can transfer the tested application archive to the
release registry and use its repository digest in the upgrade rehearsal.
The standalone rehearsal still reports its rollout and data results.
The release review still requires the selected published 0.x baseline.
