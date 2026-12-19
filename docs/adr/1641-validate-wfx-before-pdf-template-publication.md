# ADR 1641 — Validate WFX before PDF template publication

Status: Accepted

## Context

The designed PDF layout schema checks structure. Invalid expressions
in a translation or an inactive block can be published and surface as
a failure only when that part of the template is printed.

## Decision

Allow PDF layouts to provide an optional publication check. Run it
for initial publication and new versions. The built-in layout uses
the WFX parser on every expression position and translation. Treat
plain text and evaluated values as text.

## Consequences

Existing saved definitions remain readable for repair. Draft previews
and historical rendering retain their current layout contracts.
