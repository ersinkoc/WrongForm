# ADR 1532 — Recover completed checkout in the original session

Status: Accepted

## Context

A saved draft can reopen its original respondent session. After its
hosted checkout link expires, the reopened form has no payment ID in
memory and a new checkout request cannot reopen the link.

## Decision

Let the runtime opt into recovering a completed, expired checkout.
Find the reservation under the original respondent proof, current quote,
provider account and mapped checkout data. Query the provider and check
the current reservation again. Return its existing ID and a verification
action without checkout instructions. Sending the response still requires
fresh provider verification and the atomic reservation consume.

## Consequences

The reopened form can offer an explicit send action after finding the
confirmed payment. The proof stays with the existing draft resume flow.
Unavailable funds, conflicting answers and consumed reservations cannot
recover the ID.
