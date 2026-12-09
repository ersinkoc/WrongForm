# ADR 1006 — Route respondent contact verification

Status: Accepted

## Context

A published form can verify an email address or phone number while a session belongs to a dedicated database.

## Decision

Use the assigned database for the challenge, failure counter, field binding, and verified contact. Resolve the configured delivery channel and contact protection keys on the primary. A sensitive contact on a dedicated target requires a previously committed protection key. A failed delivery closes only the matching challenge on the assigned database.

## Consequences

The existing attempt limit and delivery contract apply to both placements. Reopening the session restores its verified contact from the assigned database.
