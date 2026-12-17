# ADR 1348 — Align Caddy and Node upstream keep-alive limits

Status: Accepted

## Context

The [ARM64 desktop Safari run](https://github.com/ersinkoc/WrongForm/actions/runs/49944065257/job/153939190977) received HTTP 502 on the PDF upload POST. Caddy reported a reset reading from the application socket. The Node 26.13.1 listener keeps idle connections for five seconds plus a one-second socket buffer, while Caddy's default is two minutes. [Caddy HTTP transport](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#the-http-transport)

## Decision

Keep idle upstream connections for at most four seconds in the packaged Caddy routes and the native browser fixture. Keep the same HTTP and verified HTTPS destinations and continue to send each upload POST once.

## Consequences

Caddy opens a fresh application connection after its shorter idle limit. Uploads can continue to reuse recent connections, and no retry is added where the result of a POST is uncertain.
