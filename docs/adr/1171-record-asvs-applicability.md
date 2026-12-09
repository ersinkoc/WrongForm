# ADR 1171 — Record ASVS applicability decisions

Status: Accepted

## Context

The inventory from ADR 1129 distinguishes evidence, known gaps and unassessed requirements. Some ASVS requirements are conditional on protocols or deployment roles absent from the bundled WrongForm distribution.

## Decision

Record a requirement as not applicable only with a written reason and at least one local evidence link. Keep it in the inventory and count it separately from passed evidence. Revisit the decision when the distribution adds a protocol or changes its role. Operator-installed components are outside these product assessments.

## Consequences

The versioned Level 2 inventory still contains every target identifier. Reviewers can see the basis for each applicability decision and recognize genuinely unassessed requirements.
