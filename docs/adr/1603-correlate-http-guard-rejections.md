# ADR 1603 — Correlate HTTP guard rejections

Status: Accepted

## Context

The HTTP adapter logs matched access denials and server exceptions.
Operators also need to correlate request validation, business-rule and
rate-limit rejections with the response they received.

## Decision

Use the existing local operational writer. For matched routes, log
400, 413, 415 and 422 as request rejections, 402 as a business-rule
refusal and 429 as a rate-limit refusal. Preserve the existing 403 and
5xx diagnostics. Include the generated request ID, static operation ID
and response status. Exclude request, exception and identity data.

## Consequences

The records are diagnostic events through the existing process log.
An unavailable writer leaves the response and its decision intact.
