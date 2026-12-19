# ADR 1637 — Verify the candidate ASVS inventory

Status: Accepted

## Context

The candidate readiness report reads the Phase 7 exit checklist. Its
ASVS checkbox can disagree with the candidate's generated inventory.

## Decision

Read the candidate's ASVS document from Git. Verify its complete
identifier set against the pinned ASVS Level 2 inventory digest.
Regenerate the inventory from the authored decisions and verify local
evidence paths in the same commit. Record the state and the identifiers
awaiting assessment in the candidate report.

## Consequences

Missing, invalid or unassessed inventory evidence keeps candidate
acceptance open. The Phase 7 checkbox and the release review of known
gaps remain applicable.
