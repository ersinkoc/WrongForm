# ADR 1496 — Bind installation capacity evidence to the candidate

Status: Accepted

## Context

Capacity reports preserve measured database counts and timing samples. A
historical report or a reduced rehearsal can otherwise be mistaken for a
full measurement of the selected release candidate.

## Decision

Read the Git commit and cleanliness at the start and end of completed
rehearsals. Record the starting commit and whether both checks found the
same clean source. For release evidence, check the exact candidate, a clean source
tree, the full installation counts, and both sets of twenty raw samples.
Recompute nearest-rank P95 and require both results below 500 ms.

## Consequences

The checker reads the report without rerunning the database fixture.
Reduced, interrupted and historical runs remain useful for diagnosis.
They cannot satisfy the full candidate capacity check.
