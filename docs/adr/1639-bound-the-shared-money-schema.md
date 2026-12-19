# ADR 1639 — Verify the shared money bounds

Status: Accepted

## Context

The money field and expression functions use exact, signed minor
units. Vld's integer validator already checks the safe integer range.
Some consumers repeat the same check after parsing.

## Decision

Test both inclusive bounds in the common Vld schema and its generated
JSON Schema. Use the shared parser when reading money. Checks for new
amounts created by arithmetic and the positive payment constraint
apply at their own boundaries.

## Consequences

The generated money schema records both bounds. Valid saved amounts
including zero and negative amounts remain readable. Currency rules
still belong to the relevant field, formatter or payment provider.
