# ADR 1400 — Confirm refunds from the inbox

Status: Accepted

## Context

Operators need to confirm an exact amount and check a known pending refund after reopening a response.

## Decision

Show the refund form only to an organization manager on a captured payment with a recorded balance and no unresolved refund. The dialog submits the amount the operator saw, including for a full refund. A retry in the dialog retains the exact amount and idempotency key.

Add a manager-only refresh operation scoped to the response and local refund ID. It reads a known provider refund under the original account binding and records the result. A reservation without a provider refund ID cannot be refreshed by this operation. Terminal results come from the assigned database.

## Consequences

The provider balance is revalidated on creation. A changed balance can require a new confirmation. Checking a pending refund never creates another refund.
