# ADR 1143 — Correlate HTTP security failures

Status: Accepted

## Context

The HTTP adapter returns generic error responses and provides a generated request identifier. Operators need a corresponding local record when a registered operation refuses access or an exception crosses the HTTP boundary.

## Decision

Use the existing structured operational log sink. Report a matched operation returning HTTP 403 at warning level and an exception converted to HTTP 5xx at error level. Each record contains the generated request identifier, the static operation identifier when available and the HTTP status. Ordinary readiness results and unmatched routes do not generate these records. The record carries no client-supplied values, credentials, exception messages or stacks.

## Consequences

Operators can correlate an error response with one local record. An unavailable diagnostic sink cannot alter the response or its access decision. The HTTP client contract and audit storage are unchanged.
