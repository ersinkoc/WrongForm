# ADR 1525 — Repeat confirmed session logout

Status: Accepted

## Context

A server can commit logout while a browser loses its response. A retry
with the old cookies can then leave the browser cookies uncleared and
other management tabs without confirmed termination.

## Decision

Validate the request's session and CSRF proof format as before. If the
identity service reports that the presented session is already inactive,
return the ordinary successful cookie-clearing response. Propagate
invalid CSRF, absent credentials and other failures. Only a real session
revocation writes its audit record.

## Consequences

A retry can clear the browser and notify other tabs after the original
response is lost. Requests without session proof retain their behavior.
