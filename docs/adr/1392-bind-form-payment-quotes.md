# ADR 1392 — Bind payment quotes to the published response context

Status: Accepted

## Context

Phase 8 allows a published form to calculate a payment total from respondent answers. The submit API carries a single payment intent reference. The amount expression and the visibility of the payment field can depend on the response.

## Decision

Calculate the quote on the server from the respondent session's immutable publication and the engine's active form values. An active payment field must evaluate to a positive safe integer in minor units and an uppercase three-letter currency supported by its provider. A session with multiple active payment fields cannot open a payment intent.

Expose a read-only quote on the respondent session. Resolve payment fields on the engine's active submission path and use the owning plugin's registered payment provider. Re-evaluate the price after dropping inactive inputs and reject an unstable submission path. The published field declares the amount expression, localized description, and capture mode. The server validates its value and the provider currency before exposing the quote.

Bind an intent to the tenant, respondent session, publication, payment field, provider, currency, amount, and capture mode. Recompute the amount on submit and require the bound provider to confirm the same amount, currency, and status before attaching the intent to the saved response. For capture, compare the amount received. For authorization, compare the capturable amount. Persist the final consumption of the intent in the same transaction as the response. [Stripe PaymentIntent fields](https://docs.stripe.com/api/payment_intents/object)

Bind each outbound creation attempt to a stable idempotency key before the provider call. Client secrets stay out of request logs and response events. Retry rules must account for the provider's idempotency key lifetime. [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)

## Consequences

Changing the answers can invalidate a previously prepared intent. The client can initiate another checkout using the current answers. The initial quote service can be verified without a live provider account.
