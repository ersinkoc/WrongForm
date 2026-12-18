# ADR 1540 — Recover respondent link page loading

Status: Accepted

## Context

Public tracking, external approval, and document verification pages
share a runtime entry point. When their separately loaded page module
is unavailable, the empty loading fallback gives visitors no recovery.

## Decision

Show a localized loading state while the link page module loads. On a
failed import, show a localized error and a user-initiated reload
action. Reload the current document so its path, query and fragment
continue to identify the original link. The fallback submits no action.

## Consequences

Visitors can recover from a failed module request without reconstructing
the link, and status or approval content still loads through its original
route with its existing authorization.
