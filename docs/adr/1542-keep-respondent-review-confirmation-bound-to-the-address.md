# ADR 1542 — Keep respondent confirmation bound to the address

Status: Accepted

## Context

Draft continuation and emailed correction open neutral review documents.
The browser can switch fragments without replacing those documents.
The old confirmation or a pending correction exchange can outlive
the address it was opened for.

## Decision

Read the current fragment on either review route. Reset confirmation
state when the proof changes and abort any correction exchange on
unmount. Check the current proof before sending a continuation form
or opening the correction editor after an asynchronous exchange.
Preserve the existing explicit confirmation and POST destinations.

## Consequences

The visible action follows the current email link and history.
Changing the fragment alone sends no confirmation request.
