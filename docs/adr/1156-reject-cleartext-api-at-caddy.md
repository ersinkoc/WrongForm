# ADR 1156 — Reject cleartext API requests at Caddy

Status: Accepted

## Context

Caddy automatically redirects port 80 traffic. An API client can follow that redirect after already transmitting an unencrypted request.

## Decision

Keep certificate automation and define the port 80 behavior explicitly. Redirect only GET and HEAD requests that accept HTML and match a management or public document path. Retain the requested host and URI. Reject other port 80 requests with a non-cacheable response and no redirect. Do not proxy port 80 to the app.

## Consequences

Browsers can follow existing HTTP links to WrongForm pages. API, health, upload, download and asset clients must use their HTTPS endpoints directly. Public ingress behavior is the same with either bundled upstream transport.
