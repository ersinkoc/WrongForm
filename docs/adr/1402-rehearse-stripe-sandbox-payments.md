# ADR 1402 — Rehearse Stripe sandbox payments

Status: Accepted

## Context

The Stripe adapter, respondent HTTP routes, PostgreSQL and administrative refunds need a repeatable acceptance scenario together.

## Decision

Run one fixture against a recorded Stripe protocol in regular PostgreSQL tests. Run the same fixture against Stripe on explicit local opt-in with a test-mode key. Complete hosted Checkout interactively using Stripe test data. Save the private checkout link to a permission-restricted temporary file.

Check that an unpaid or changed-price response cannot be saved, then save and replay one verified response. Verify a partial refund and the remaining refund through the management API.

## Consequences

The repository can verify the integrated application without an external credential. The release acceptance record still requires a successful sandbox run.
