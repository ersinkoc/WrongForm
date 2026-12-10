# ADR 1271 — Render private PDF previews per request

Status: Accepted

## Context

Overlay source PDFs can contain confidential material. ADR 0547 retained
small page images in API process memory across requests.

## Decision

Keep rasterized private pages in the request only. Each authorized
request reads and verifies the current private source before rendering
the requested page at 120 DPI. Preserve the existing access checks,
rate limit and no-store response policy.

## Consequences

Revisiting a page requires another private storage read and rasterization.
Storage and renderer errors surface on the request that encounters them.
No cached copy of the raster remains in the API process after the request
completes. This supersedes the cache decision in ADR 0547.
