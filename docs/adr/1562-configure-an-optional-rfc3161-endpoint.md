# ADR 1562 — Configure an optional RFC 3161 endpoint

Status: Proposed

## Context

The PAdES worker supports local signatures. The timestamp verifier and
PDF assembly have automated evidence using a synthetic authority, and
production needs an approved delivery and trust policy.

## Decision

Let the installation administrator configure one exact public HTTPS TSA
endpoint and pin its signing certificate. Expose a separate timestamped
signing provider for explicit selection in a published template. Use the
bounded core network transport with redirects refused and private address
destinations denied. Send an RFC 3161 request containing the signature
imprint and nonce. Keep the document, identity and tenant records local.
Use ADR 1410 to verify the response against the pinned certificate.

## Consequences

The connection is disabled until configured. Timestamped jobs fail before
publication if an approved endpoint or a verified token is unavailable.
Previously published local-signing policies continue to use local signing.
Implementation requires human approval for the external service decision.

[RFC 3161 HTTP transport](https://www.rfc-editor.org/rfc/rfc3161.html#section-3.4)
