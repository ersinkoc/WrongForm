# ADR 1396 — Keep checkout in the respondent's form session

Status: Accepted

## Context

Redirecting the form document to a payment provider can lose answers or session proof. A provider return is also insufficient evidence that funds were collected.

## Decision

Validate answers before creating checkout. Return the final server quote with the checkout instructions. Open the hosted page in a separate tab and keep the original form session and local payment ID in memory. Subsequent response attempts send that ID through the authenticated session endpoint. Only server verification of matching funds can create a receipt.

Derive the return URL from the installation's canonical address and use a fixed, neutral page. The return URL carries no respondent proof, answers or checkout identifier. Ship Stripe in the installation catalog and let each organization enable it and provide its own key.
