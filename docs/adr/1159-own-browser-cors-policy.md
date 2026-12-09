# ADR 1159 — Keep browser CORS policy in the HTTP host

Status: Accepted

## Context

WrongForm's browser applications use same-origin requests. Public form embeds run in an iframe and the SDK also supports server-to-server callers. A route can return its own headers, so a first-party or plugin route could inadvertently enable cross-origin reads.

## Decision

Remove CORS response headers at the shared application response boundary, including those returned by plugins. Preserve route bodies, status codes and other response headers. Public form framing remains governed by the published form's CSP policy.

## Consequences

First-party and contributed routes use the same browser policy. The bundled proxy preserves it. Operators who replace the proxy must preserve the application's response policy.
