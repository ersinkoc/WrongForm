# ADR 1046 — Honor assigned legal holds during manual removal

Status: Accepted

## Context

An assigned database holds the current form, responses, and legal holds. Retained primary rows can have different revisions or hold states.

## Decision

Use the assigned database for lookup, revision checks, legal hold checks, and archiving or hiding. Resolve current membership and workspace access on the primary and record blocked operations on its audit chain. Commit allowed changes with their existing target events.

## Consequences

A current hold blocks manual removal even when the primary contains older content. A released hold permits the existing soft removal behavior.
