# ADR 1231 — Stream management image previews with current authorization

Status: Accepted

## Context

The form editor, document designer and theme settings use short-lived
file addresses for private image previews. Management already supplies
the current organization session when it requests a preview.

## Decision

Use the existing image endpoint and `X-WF-Media-Transport: stream`
negotiation for management previews. Each request applies the current
workspace or theme permission and selects a clean raster image from the
owning database. Stream using the recorded storage driver and standard
private-file headers and ranges. Preserve signed responses for earlier
clients and the SDK's signed-response fallback for earlier servers.

## Consequences

Current management previews use one authorized request. The browser
continues rendering previews as image blobs. The compatible signed link
response remains available to clients that omit the transport header.
