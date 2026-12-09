# ADR 1168 — Configure and verify Caddy client IP attribution

Status: Accepted

## Context

The app's IP-based controls default to the TCP peer. The Caddy deployment overlay lacked a way to pass the existing trusted-proxy environment variable to the app container.

## Decision

Pass through `WRONGFORM_SECURITY_TRUSTED_PROXIES` in the Caddy overlay. Document using an installation-assigned, stable Caddy address on the private network. Keep the existing empty default. Caddy uses its default forwarding policy at the first public hop.

## Consequences

The packaged test checks shared IP budgets before configuration and separate client budgets after setting the Caddy address. Requests from one client stay in the same budget when a client-supplied forwarding header changes. External proxies need their own trust and address configuration.
