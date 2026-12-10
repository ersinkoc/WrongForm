# ADR 1222 — Stream privacy archives with live authorization

Status: Accepted

## Context

The privacy settings page currently adds a signed query to a private ZIP download. The grant endpoint and the streaming endpoint check the same current organization and protected workspace permissions.

## Decision

Add GET and HEAD on the archive content address with those existing live checks. Preserve file association, readiness, expiry, disposition and ranges. An optional non-secret organization parameter must match the resolved organization, so navigation from a stale browser tab stops. The page checks HEAD and starts a native browser download. The SDK opens the content stream and falls back only when the server does not implement the route.

## Consequences

Current management downloads carry no grant in the request address and stream to disk. The signed routes remain available to legacy clients.
