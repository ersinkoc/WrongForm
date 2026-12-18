# ADR 1537 — Conceal management during account session revocation

Status: Accepted

## Context

Account security can end a group of sessions that includes this browser.
The confirmation dialog left account content visible while awaiting the
result. An unreachable server could leave the page in that state.

## Decision

After confirmation, keep the dialog visible and conceal the page and its
other overlays while the request is pending, after an error, and until
navigation after success. An explicit cancel after an error returns to the
mounted account page. Recent authentication and retry use the existing
actions in the dialog. The pending state prevents dismissal.

## Consequences

General and provider-scoped sign-out use the same presentation. Actions
that end sessions on other devices or accounts retain their existing flow.
