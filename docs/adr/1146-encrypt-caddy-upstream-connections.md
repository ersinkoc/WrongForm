# ADR 1146 — Encrypt bundled Caddy upstream connections

Status: Accepted

## Context

The bundled Caddy edge accepts HTTPS while its application and certificate-permission requests use cleartext on the container network.

## Decision

Offer a Compose overlay for an operator-provisioned private CA and an app certificate with the DNS name `app`. Both app listeners use HTTPS when configured. Caddy verifies that name and the mounted CA on both connections. The permission callback reaches a Caddy listener bound to loopback, and that listener makes the authenticated HTTPS connection to the app. Preserve the external Host on application requests.

## Consequences

The overlay has no cleartext fallback. Operators renew certificate files and restart both services to activate them. The original installation path remains available, so deployments without the overlay still need to account for internal cleartext in ASVS.
