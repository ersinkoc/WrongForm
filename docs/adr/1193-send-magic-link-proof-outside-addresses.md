# ADR 1193 — Keep email sign-in proofs outside HTTP addresses

Status: Accepted

## Context

The management email sign-in proof currently appears in the document and confirmation addresses. The existing browser cookie binds an explicit confirmation to the digest of that proof.

## Decision

Send new links with the proof in the fragment on `/api/v1/auth/magic-link/review`. The neutral, nonce-protected page submits the proof in a same-origin request body to `/prepare`. Preparation derives the existing browser cookie from a fresh nonce and the proof digest, without looking up an account, consuming the link or creating a session. The user explicitly submits the prepared confirmation form. It sends both values in a same-origin body to `/confirm` and verifies the existing host-only cookie binding before redemption.

Keep the legacy document and confirmation paths for existing clients. Preserve the ten-minute lifetime, single-use transaction, attempt limits, audit records, stored destinations and MFA policy. Keep the delivery provider and queue unchanged.

For HTTPS termination in front of an HTTP listener, accept the exact saved installation origin only if its authority matches the incoming request. Forwarded origin headers do not participate in this check.

## Consequences

New links omit the proof from HTTP addresses. Link previewing may prepare a browser confirmation and leaves the link usable. The new confirmation page requires JavaScript to read the fragment and offers a return to sign-in if preparation fails.
