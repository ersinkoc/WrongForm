# ADR 1503 — Bound AI generation catalog lookups

Status: Accepted

## Context

Image and local-model policy checks can query a provider's catalog before
securing a generation slot. These queries are independent of token usage.

## Decision

Allow sixty generation catalog lookups per organization per rolling minute.
The primary database shares that budget across API and worker replicas and
across providers. Check it before every actual catalog lookup. Within one
generation request, a fallback using the same provider reuses its catalog.
Excess calls report `rate_limited` before contacting the provider.

## Consequences

Text generation that needs no capability check and manual connection checks
retain their own limits. An unattempted generation does not reserve tokens.
