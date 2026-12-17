# ADR 1455 — Connect iyzico administrator refunds

Status: Accepted

## Context

The existing refund screen can serve the single-item iyzico checkout. The signed checkout result validates the original amount. Transaction Details provides the merchant's current refund ledger, including refunds initiated outside WrongForm.

## Decision

Use signed checkout retrieval and the credentialed Transaction Details read to establish the refundable balance. Match payment, basket, original amount and currency. Require a consistent single-item ledger and treat reported cancellations or unknown refund outcomes as unavailable for new refunds.

Send Refund V2 once under the original account binding with the reserved WrongForm reference. A signed success response completes the refund. Use the same reference for subsequent read-only lookups in Transaction Details. An uncertain create stays reserved for reconciliation.

## Consequences

Existing organization and workspace authorization, audit, reservation and receipt behavior apply. The adapter sends requests only to the already approved iyzico API host for the selected mode.

[Transaction Details](https://docs.iyzico.com/en/advanced/reporting-service) · [Refund V2](https://docs.iyzico.com/en/advanced/refund-and-cancel)
