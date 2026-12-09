# ADR 1169 — Reject repeated scalar query parameters

Status: Accepted

## Context

The HTTP adapter validates declared query parameters as single strings. `URLSearchParams.get()` selects the first occurrence, leaving additional values in the URL passed to the handler.

## Decision

Reject repeated values for declared scalar query parameters before dispatch with a `422 validation.failed` problem. Identify the parameter in the problem without echoing its values. Signed downloads and existing protocol handlers that already validate repetitions retain their own error contracts.

## Consequences

Declared scalar query values have one interpretation. Signed downloads continue to treat invalid signatures as unavailable files. Routes that parse their own input remain responsible for their documented parameter rules.
