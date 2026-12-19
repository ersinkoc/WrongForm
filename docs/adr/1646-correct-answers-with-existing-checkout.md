# ADR 1646 — Correct answers with an existing checkout

Status: Accepted

## Context

Payment verification can return a field issue from final response validation. The checkout panel hides the form, including the field that needs correction.

## Decision

Show the editable form after a field issue and reuse its normal field focus and wizard page handling. Retain the checkout in the original session. The next explicit submission includes the same payment ID. While correcting, an unconfirmed payment leaves the answers editable and asks the respondent to check them or retry verification.

## Consequences

The provider reservation and price remain subject to the existing server verification. Correcting answers does not initiate a second checkout.
