# ADR 1157 — Verify the bundled Caddy cipher suites

Status: Accepted

## Context

The packaged Caddy smoke verifies protocol versions and certificate trust. ASVS 5.0.0-12.1.2 also calls for recommended cipher suites.

## Decision

Keep the pinned Caddy image's [default TLS policy](https://github.com/caddyserver/caddy/blob/v2.11.9/modules/caddytls/values.go). It limits TLS 1.2 to ECDHE with AES-GCM or ChaCha20-Poly1305 for both ECDSA and RSA certificates. Caddy delegates TLS 1.3 suite selection to Go and keeps protocol preference at TLS 1.3.

## Consequences

The packaged smoke verifies approved suites and refusal of CBC-only TLS 1.2 on the primary and on-demand hostnames using a local ECDSA CA. The RSA policy is covered by the pinned source review. External ingress and private transports require separate evidence.
