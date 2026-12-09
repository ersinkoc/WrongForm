# ADR 1145 — Verify bundled HTTPS transport

Status: Accepted

## Context

The bundled deployment terminates HTTPS in Caddy. Its deployment smoke verifies HSTS and needs direct evidence of transport negotiation and hostname validation.

## Decision

Keep Caddy's managed TLS defaults. In the packaged loopback fixture, trust only the fixture CA for the test. Verify explicit TLS 1.2 and 1.3 handshakes, default TLS 1.3 negotiation, rejection of older protocol versions, and rejection when the certificate name or trust anchor fails validation. Verify the HTTPS redirect preserves the requested resource and a mismatched HTTP Host receives a refusal.

## Consequences

The test verifies the bundled public edge with a local CA. Production deployments verify their public certificate at each hostname. The private connections from Caddy to the app remain separately tracked for ASVS.
