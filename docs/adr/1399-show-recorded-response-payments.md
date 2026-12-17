# ADR 1399 — Show recorded response payments

Status: Accepted

## Context

An operator opening a submitted response needs the payment and refund state even if the payment provider is unavailable.

## Decision

Include a payment snapshot in the response detail for readers with workspace access. Derive capture from the consumed intent and verified events. Use the greater of cumulative provider refunds and successful local refunds, since they can describe the same transactions. Show the most recent 20 refund requests with any unresolved request first.

Read from the assigned database using the response's authorization scope. Expose only status, currency, amounts, request dates and local refund IDs. The response revision continues to govern response edits.

## Consequences

Opening the panel works without provider credentials. It shows recorded activity as of the read. Provider confirmation and refund creation use separate operations.
