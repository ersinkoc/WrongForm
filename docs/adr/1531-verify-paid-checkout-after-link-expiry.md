# ADR 1531 — Verify paid checkout after link expiry

Status: Accepted

## Context

A respondent can complete checkout and return to the same form after
the hosted link expires. The local checkout deadline prevents the
submission route from looking up that payment with the provider.
[Stripe Checkout Session](https://docs.stripe.com/api/checkout/sessions/object) · [iyzico Checkout Form Retrieve](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-retrieve)

## Decision

Apply the expiration to creating and reopening the checkout link.
While the original respondent session remains valid, query the current
provider state for its completed local reservation. Require the same
payment mode, quote, account and respondent scope, then consume the
reservation once in the response transaction.

## Consequences

A respondent can submit after the deadline if the provider confirms the
required funds. Expiration cannot create another checkout for the same
reservation. Pending, failed or mismatched payments still yield 402.
