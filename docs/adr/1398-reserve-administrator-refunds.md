# ADR 1398 — Reserve administrator refunds

Status: Accepted

## Context

A lost refund response can leave the transaction pending locally after Stripe has already returned the money.

## Decision

Require an authenticated human with tenant management authority and read access to the response workspace. Accept an explicit amount in minor units or the entire verified remaining balance. Require an idempotency key and bind it to the request.

Reserve the exact amount under a payment row lock and audit the request before contacting the provider. Keep one unresolved refund per payment. Bind every retry to the original account and local refund ID. Replay uncertain creation only during the first 15 minutes. After a provider refund ID is saved, read its status without issuing another refund.

## Consequences

Payment and refund records move together with the tenant. A request can be pending, successful or failed. Unresolved attempts outside the retry window require reconciliation. The original form response is retained.

[Stripe refunds](https://docs.stripe.com/api/refunds/create) · [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests)
