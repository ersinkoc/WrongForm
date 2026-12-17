# ADR 1397 — Verify Stripe payment notifications

Status: Accepted

## Context

Stripe can deliver events more than once or in a different order from their creation. A notification from one account must never change another organization's payment records.

## Decision

Route each notification by organization and enabled provider. Verify the raw request with its organization-specific Stripe signing secret and a five-minute timestamp window. Authenticate test and live events separately. Re-read the current Checkout Session under the same credential snapshot that opened it, including its PaymentIntent and charge.

Record capture, failure and cumulative refund only for the matching local payment, provider reference, account binding, currency and amount. Lock the payment while recording the normalized event and adding it to the transaction's outbox. Deduplicate deliveries and prevent older observations from regressing captured or refunded payments.

## Consequences

The organization database stores normalized payment events and no Stripe payloads. Payment events travel with the tenant's response content. Webhooks never create responses or issue refunds.

[Stripe webhook delivery and verification](https://docs.stripe.com/webhooks)
