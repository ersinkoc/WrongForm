# ADR 1545 — Send invitation proofs in headers

Status: Accepted

## Context

Invitation email links carry the proof in a fragment, but the SDK used it as an HTTP path segment when confirming. Request URLs can appear in intermediary logs.

## Decision

The administration app and JavaScript SDK send `POST /api/v1/invitations/accept` with the invitation proof as an explicit Bearer credential. The request omits cookies and session CSRF credentials. Existing clients can continue to use the original path. Both paths use the same proof validation, IP rate limit, and atomic membership activation.

## Consequences

New confirmation requests have a fixed URL. The original path retains its existing exposure until retired. Confirmation still issues no session and preserves ADR 1135's separate sign-in flow.
