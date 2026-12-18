# ADR 1456 — Reconcile single-attempt refunds

Status: Accepted

## Context

iyzico can record a refund whose response never reaches WrongForm. The local reservation blocks a second create. The merchant report can later prove the original refund through its conversation reference.

## Decision

Extend the existing refund refresh action to check a single-attempt reservation by local reference when its provider implements read-only reconciliation. The original account binding, submission scope, recorded amount and currency apply. A known completed outcome can settle the existing claim. Missing or inconclusive evidence leaves it reserved.

Show the status check in the inbox for pending refunds and single-attempt reservations. Checking status uses the existing authorization and sends no refund creation request.

## Consequences

Reconciliation can run while the original request is in flight because the claim is single-attempt and both paths use its existing compare-and-set. Providers without reconciliation keep the existing conflict behavior for unconfirmed reservations.

[iyzico Transaction Details](https://docs.iyzico.com/en/advanced/reporting-service)
