# ADR 1616 — Expire respondent checkout links in place

Status: Accepted

## Context

A respondent can keep the form open beyond the hosted checkout deadline.
A link that remains in the page can still be opened from its context menu.
The unconfirmed payment message also continues to direct the respondent to
that link.

## Decision

Remove the hosted link when its deadline passes. Recheck on tab visibility
changes and page restoration. Keep explicit verification for the same
payment reservation. Explain that an expired link can still be followed by
verification of an already completed payment.

## Consequences

The page updates without reload or a new checkout request. The server
continues to verify funds and consume the reservation when a response is
accepted. The respondent still controls when to send the response.
