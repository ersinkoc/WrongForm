# ADR 1394 — Verify payments in the respondent submission flow

Status: Accepted

## Context

Checkout and submission are separate requests. Checkout credentials and respondent values may change between them.

## Decision

A provider opens a checkout account from a coherent configuration and credential snapshot. Its private binding identifies the account and generation. The core hashes the binding before persistence. Account preparation performs no upstream I/O.

Checkout accepts only respondent values and derives the price from the pinned publication. Creation uses the stable local intent ID as its idempotency reference. Provider callbacks receive a deadline and run outside database transactions. A ready replay returns the same checkout instructions during their validity.

Submission evaluates the payment field from the validated values and looks up the local intent for the same session, publication, account and quote. Capture requires captured funds. Authorization requires capturable funds. The confirmed amount and currency must match exactly. An active payment with no matching proof returns 402. Successful retries reuse the existing receipt.

## Consequences

Provider checkout, response writes and webhook processing have independent lifecycles. The local reservation is consumed in the response transaction.
