# ADR 1492 — Require Sheets consent navigation context

Status: Accepted

## Context

The Google Sheets consent callback consumes a tenant-bound OAuth attempt
before it exchanges the provider code. The provider returns the browser by
redirecting its top-level document.

## Decision

Share the Fetch Metadata validation from ADR 1491. Keep the existing HEAD
refusal. When the metadata is present, require a top-level document navigation
before parsing or consuming consent proof. Reject other contexts with 403.

## Consequences

The return still requires an authorized organization manager, the initiating
session, the browser cookie and unconsumed consent state. Clients that omit
Fetch Metadata undergo the same proof checks.
