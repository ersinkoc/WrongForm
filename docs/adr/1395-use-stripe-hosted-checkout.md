# ADR 1395 — Use Stripe-hosted Checkout

Status: Accepted

## Context

Stripe's PaymentIntent client secret is intended for the current browser and should not be stored. WrongForm persists encrypted checkout instructions to resume an interrupted attempt.

## Decision

Use Stripe-hosted Checkout for one-time card payments and authorizations. Send the fixed price in currency minor units and use the local payment ID as Stripe's idempotency key and client reference. Use the Checkout Session ID as the private provider reference. Validate the hosted URL against that ID and Stripe's default Checkout origin.

Fetch the Checkout Session with its expanded PaymentIntent and charge to verify captured or capturable funds. Require a completed session, matching currency and exact amounts. Reject refunded or disputed charges. Keep API access on api.stripe.com and pin the API version. The browser return address is supplied by the installation. It contains no session credential, form answers or provider identifier.

## Consequences

Card entry stays on Stripe's page. The Stripe package ships independently from runtime activation, which requires the installation return page and respondent checkout controls. Webhooks and refunds are added with their own authorization and idempotency contracts.

[Stripe Checkout Sessions](https://docs.stripe.com/api/checkout/sessions/object) · [PaymentIntent client secret](https://docs.stripe.com/api/payment_intents/object#payment_intent_object-client_secret)
