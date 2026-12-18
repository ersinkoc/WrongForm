# ADR 1498 — Bind payment sandbox evidence to the candidate

Status: Accepted

## Context

The recorded payment tests and the merchant sandbox rehearsals share the
same WrongForm assertions. Release review needs a durable result from each
real sandbox against the selected commit.

## Decision

Allow each real sandbox rehearsal to write a private report after it
completes. Record source identity, two refused submissions, the successful
response count, and observed charge and refund amounts and states. Export
only those fields. Verify both providers against the same candidate SHA,
including the fixture currency, amount and fully refunded balance.

## Consequences

Recorded runs continue to validate the product without creating sandbox
release evidence. The two merchant accounts and successful hosted checkout
rehearsals remain necessary for acceptance.
