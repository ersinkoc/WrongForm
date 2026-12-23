# ADR 1669 — Record realtime refusals locally

Status: Accepted

## Context

HTTP refusals produce a local warning with a static operation and status. The WebSocket gateway closed refused connections and malformed messages without a record. ASVS 16.3.3 requires attempts to bypass security controls to be logged.

## Decision

The gateway writes a warning when it refuses an origin, an organization access policy, a malformed or binary message, or a connection above its limit. A failed connection setup is written as an error. Each record holds the operation `openRealtime` and a fixed reason or error code. Client addresses, cookies, origins and message contents stay out of the record, as they do for HTTP. An expired or missing session is ordinary traffic and is not recorded, which matches HTTP `401`.

## Consequences

An operator can count refused realtime access without telemetry. A logging failure does not affect the connection.
