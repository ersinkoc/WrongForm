# ADR 1457 — Rehearse iyzico sandbox payments

Status: Accepted

## Context

Recorded responses verify WrongForm's checkout and refund logic. Release evidence also requires a real merchant sandbox checkout through the published form flow.

## Decision

Run the same packaged adapter and PostgreSQL scenario against recorded responses by default. Allow an explicit sandbox rehearsal with separate sandbox credentials and an HTTPS installation origin. Use the existing plugin network facade for the real sandbox branch and synthetic buyer data for both modes.

Ask the operator to complete the hosted checkout with an iyzico test card. Write the checkout URL to a private temporary file and print only its path. Reject unpaid and changed-price submissions, accept one verified response, and verify a partial refund followed by the remaining refund. Exercise the fixed POST return handler locally.

## Consequences

CI remains independent of merchant credentials. Release evidence for the real provider requires a completed sandbox run and excludes credentials and checkout URLs.

[iyzico sandbox](https://docs.iyzico.com/en/getting-started/preliminaries/sandbox) · [Test cards](https://docs.iyzico.com/en/add-ons/test-cards)
