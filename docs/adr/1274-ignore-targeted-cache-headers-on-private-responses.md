# ADR 1274 — Ignore targeted cache headers on private responses

Status: Accepted

## Context

An intermediary can apply a targeted response directive ahead of
`Cache-Control`. A handler's targeted directive can therefore conflict
with the application policy introduced by ADR 1182.

## Decision

On responses subject to `no-store`, remove `CDN-Cache-Control`, fields
ending in `-CDN-Cache-Control`, `Surrogate-Control`, `X-Accel-Expires`
and `Expires`. Apply the same rule to a handler's explicit `no-store`.
Keep range, ETag and cookie behavior. Preserve public asset headers.

## Consequences

The origin controls the storage policy for protected responses. Operators
still control intermediary configuration that can override origin policy.
[RFC 9213](https://www.rfc-editor.org/rfc/rfc9213.html) · [nginx proxy response caching](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_cache_valid)
