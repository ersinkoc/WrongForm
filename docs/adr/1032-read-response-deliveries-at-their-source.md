# ADR 1032 — Read response deliveries at their source

Status: Accepted

## Context

Email delivery states and response records move together. The inbox needs to display the receipt and team notification states recorded after the move.

## Decision

Read the response, its pinned email options, outbox records, and delivery states from the assigned content database. Require the current member or scoped API key to have `submissions:read` in the active workspace on the primary database.

## Consequences

The inbox continues to display delivery counts and statuses. Recipient addresses and email bodies stay private.
