# ADR 1209 — Record runtime link authorization evidence

Status: Accepted

## Context

Public respondent documents and compatibility APIs are distinct OpenAPI operations. Their release evidence should identify the requests that expose only a confirmation document and the requests that actually redeem a proof.

## Decision

Verify cache, referrer and credential disclosure on public approval and tracking documents. Exercise credential-free resume and the legacy resume document. Cover legacy approval and correction APIs using the existing shared and assigned database fixtures.

## Consequences

The operation report records current and legacy browser entry points separately. The HTML checks cover document disclosure and the API checks cover proof redemption and access.
