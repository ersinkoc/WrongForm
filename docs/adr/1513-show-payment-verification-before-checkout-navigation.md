# ADR 1513 — Show payment verification before checkout navigation

Status: Accepted

## Context

The form reveals its verification button after a click on the hosted checkout
link. A browser can open the same link from its context menu without the form
receiving that click.

## Decision

Show the verification action as soon as the server returns a checkout.
Only that explicit action sends the form with its local payment identifier.
Keep the existing server verification and retry key.

## Consequences

The user can return from an independently opened checkout. An unconfirmed
payment leaves the form available for another verification attempt.
