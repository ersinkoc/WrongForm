# ADR 1446 — Check release evidence on the candidate commit

Status: Accepted

## Context

The 1.0 gate combines phase acceptance, CI on the release candidate, and
evidence collected outside the main CI workflow. Results on previous
commits can describe progress but cannot verify the candidate's CI.

## Decision

Use a read-only manual workflow on main to audit its selected commit.
Read the phase documents from that Git object and look up the latest
push run for the main CI workflow at that exact SHA. Require a completed
successful run, a closed Phase 7 security gate and its exit checks, and
all Phase 8 feature tasks. Record the individual results and CI run ID.

Keep release evidence that requires human review or publication in the
release checklist. The automated report covers the source and CI gates.

## Consequences

A pending or failed run stays visible and fails the candidate check.
Reviewers can attach the automated report alongside the remaining
performance, upgrade, and distribution evidence.
