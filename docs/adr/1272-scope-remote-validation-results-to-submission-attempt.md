# ADR 1272 — Scope remote validation results to one submission attempt

Status: Accepted

## Context

ADR 0363 lets later requests reuse a remote validation result for ten
minutes. Results can contain private provider data and can become stale
while a respondent is correcting or retrying an answer.

## Decision

Keep the result and its derived data in the current validation attempt.
Reuse an identical validator and parameter result only within that
attempt, including when reconstructing the receipt. Every new submission
or edit attempt resolves the pinned validators again. Successful
idempotent receipt replay continues to return its stored receipt.

## Consequences

A repeated save can observe changed provider results immediately. A
provider may receive one call per attempt for identical input. The
existing time and contribution limits still apply. This replaces the
cross-request cache decision in ADR 0363.
