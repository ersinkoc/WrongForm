# ADR 1257 — Verify response tracking across organization domains

Status: Accepted

## Context

Public status is available through both the current Bearer endpoint and
the legacy path. The installation origin serves both organizations, while
a verified custom domain scopes access to its organization.

## Decision

Exercise both transports through the real domain router in a two-organization
PostgreSQL fixture. Verify that only public workflow history is shown, expired
mail proofs require renewal, and renewal on another organization's domain
does not enqueue mail. Deliver renewal with the original verified recipient.

## Consequences

Four packaged operations gain dedicated evidence. An archived workspace
blocks its own status access and renewal without affecting the other domain.
