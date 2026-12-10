# ADR 1256 — Verify external workflow approval boundaries

Status: Accepted

## Context

Current bearer and legacy public approval endpoints share the workflow
task authorization protocol.

## Decision

Verify both transports with two organizations and distinct external
reviewers. Use local outbox delivery, expired authorizations, and task
decisions. Verify that decision proofs are bound to their tasks and that
a decision affects only its own task and workflow run.

## Consequences

The authorization report records six scoped APIs. Both transports
continue to require same-origin writes and single-use authorizations.
