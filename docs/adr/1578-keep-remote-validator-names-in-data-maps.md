# ADR 1578 — Keep remote validator names in data maps

Status: Accepted

## Context

Plugin-provided short names enter the expression context when a form receives
remote validation results. Assigning dynamic keys to a plain object ties
that operation to the object's inherited properties.

## Decision

Collect the remote entries in maps. Expose the result to the expression
interpreter as a record of own data properties. Keep the existing field
ownership, row precedence and ambiguity rules.

## Consequences

Short names are handled as data throughout construction. The same scope
rules apply in the browser and server through the shared engine.
