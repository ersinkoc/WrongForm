# ADR 1587 — Rehearse document requests on split Helm workloads

Status: Accepted

## Context

The Kind upgrade rehearsal exercises authentication, responses and readiness.
The Compose document rehearsal runs API and worker in one process. It cannot
detect a failure that occurs only with separate Helm workloads.

## Decision

Extend the Kind rehearsal with an optional renderer image. Enable the
bundled document provider for the disposable organization and use its
authenticated management session to request a draft PNG preview and a
response PDF. Check that unauthenticated requests are denied, that accepted
work completes in the worker and that its private output is a PDF.

## Consequences

The optional rehearsal can demonstrate failures independently of the
current network policy. Its normal upgrade-only mode remains usable.
