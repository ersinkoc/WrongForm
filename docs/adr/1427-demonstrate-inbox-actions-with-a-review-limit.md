# ADR 1427 — Demonstrate inbox actions with a review limit

Status: Accepted

## Context

The inbox action registry and its authorized response selection are available independently of dashboard analytics retention. Plugin authors need a packaged example they can install in a tenant.

## Decision

Add an opt-in bulk inbox action that compares the number of selected responses with a reviewer-supplied batch limit. Declare a bounded integer parameter, require response read access, and return a localized result using only the number of selected IDs. Verify the built package through conformance and an installed PostgreSQL-backed inbox.

Track the inbox example against the completed inbox action and inbox UI tasks. Keep the four-example acceptance gate for the ecosystem phase.

## Consequences

The example exercises parameter discovery, server validation and result presentation. The handler operates on the selection count and the supplied limit.
