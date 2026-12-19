# ADR 1617 — Validate encoding of API queries

Status: Accepted

## Context

The HTTP adapter validates documented query parameters after
`URLSearchParams` has silently accepted invalid percent escapes or
substituted replacement characters for malformed UTF-8.

## Decision

When the adapter owns query validation, parse the encoded query strictly
before schema and repetition checks. Accept valid UTF-8 and standard form
encoding. Report malformed encoding as a generic `422 validation.failed`
without including the original query text.

Routes that delegate repeated query fields to the handler keep their
existing decoding and error contracts, including signed downloads and
OIDC returns.

## Consequences

Valid browser and SDK queries retain their existing interpretation.
Invalid input no longer reaches ordinary list, search or filter handlers.
