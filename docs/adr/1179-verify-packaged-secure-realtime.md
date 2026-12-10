# ADR 1179 — Verify secure realtime in the packaged deployment

Status: Accepted

## Context

The editor uses the management WebSocket. A successful HTTPS document response alone does not establish that the proxy forwards WebSocket upgrades or that the upgraded connection can reach a tenant draft.

## Decision

Extend the packaged Caddy smoke to join a seeded editor draft over WSS using a valid management session. The client verifies Caddy's fixture CA and the installation hostname. Run the same check with the normal private Compose upstream and with certificate-verified HTTPS upstreams. The public cleartext listener refuses a WebSocket upgrade without redirecting it.

## Consequences

The smoke provides release evidence for both bundled Caddy configurations. The loopback development listener continues to support plain WebSockets. Independently configured production proxies need equivalent HTTPS and upgrade verification.
