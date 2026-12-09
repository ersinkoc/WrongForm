# ADR 1067 — Queue assigned workflow PDFs

Status: Accepted

## Context

The workflow step and its response can be stored on an assigned database. The workflow publisher and PDF providers remain under primary authority.

## Decision

Resolve publisher permissions and providers on the primary database. Queue the PDF and inspect its outcome on the workflow's content database. Preserve the existing repeat, cancellation and authorization checks for the step.

## Consequences

The step resumes when its assigned PDF finishes. Retried steps reuse the same request and cannot publish after permission loss or cancellation.
