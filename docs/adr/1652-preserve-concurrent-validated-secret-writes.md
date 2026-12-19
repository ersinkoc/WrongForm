# ADR 1652 — Preserve concurrent validated secret writes

Status: Accepted

## Context

A tenant secret validator runs outside the write transaction. Two
valid certificate uploads can finish in a different order than they
started, allowing one to replace a value saved during validation.

## Decision

Read the addressed secret record before validation. Apply a validated
write only while that same record remains current or while the address
is still empty if it was empty before validation. Check and write in
one database statement. A concurrent change returns `409 conflict.stale`.
Only a completed write records the update event. The comparison stays
inside the server and uses the existing stored representation.

## Consequences

The operator can reopen the settings with fresh state after a conflict.
Secret values and comparison data remain private. Writes without
validators continue to use their existing transaction.
