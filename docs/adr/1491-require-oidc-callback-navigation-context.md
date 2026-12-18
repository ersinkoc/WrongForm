# ADR 1491 — Require OIDC callback navigation context

Status: Accepted

## Context

OIDC authorization-code login and reauthentication use the provider's GET
redirect. WrongForm completes those actions when it validates the callback.
Fetch Metadata distinguishes a top-level document from other browser loads.

## Decision

Reject HEAD with 405 and `Allow: GET` before processing the callback. When any
standard Fetch Metadata header is present, require `Sec-Fetch-Mode:
navigate` and `Sec-Fetch-Dest: document` together. The identity provider may
be on another origin. Return 403 before loading provider configuration or
consuming the browser-bound state for an unsuitable request context.

## Consequences

Clients that omit Fetch Metadata still need the same signed identity token,
one-time state, matching browser cookie, nonce and PKCE proof. The callback
issues or renews sessions only after those checks succeed.
