# ADR 1609 — Enable verified renderer TLS in Helm

Status: Accepted

## Context

The Helm renderer uses a worker-only Service. Compose already supports
an operator-provided certificate and scoped trust bundle for that link.

## Decision

Offer opt-in Helm TLS using an existing serving Secret and a separate CA
Secret. Mount the private key only on the renderer. Mount the CA on the
worker for transport and on the renderer for health probes. The worker
uses the `renderer` Service name for certificate verification. Probes
verify the same name over loopback. Keep the existing worker-only network
policy and Bearer checks.

## Consequences

TLS requires a serving certificate for `renderer` and restarts when the
serving key or trust changes. Plain HTTP remains the default. The HTTPS
probes verify certificate trust as well as application readiness.
