# ADR 1454 — Verify iyzico hosted payment notifications

Status: Accepted

## Context

An iyzico browser return provides no evidence of capture. The hosted payment page can send server notifications while the respondent tab is closed.

## Decision

Accept checkout form notifications on the existing organization payment webhook. Verify the HPP V3 HMAC with the selected environment's merchant secret. Derive the delivery identifier from the verified signature, excluding unsigned fields.

Read the matching signed checkout result. Require the exact provider payment identifier and a terminal outcome consistent with the notification. Retry a success notification while the read is unconfirmed or under fraud review. The host checks the organization, current account binding, stored checkout descriptor, currency and amount before recording an event.

## Consequences

Organizations configure webhooks and V3 signing in iyzico separately for each environment. The notification can record capture or failure. Form submission still performs its own verification.

[iyzico HPP validation](https://docs.iyzico.com/en/advanced/webhook#validation-of-hpp-format) · [Checkout form retrieve](https://docs.iyzico.com/en/payment-methods/checkoutform/cf-implementation/cf-retrieve)
