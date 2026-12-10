# ADR 1182 — Enforce the API response cache policy at the HTTP boundary

Status: Accepted

## Context

Dynamic API responses can carry account data, respondent proofs or private downloads. A response handler can omit cache directives or return headers intended for a public resource.

## Decision

The HTTP adapter enforces `Cache-Control: no-store` on API responses, private file routes, authenticated handlers and responses that set cookies. This also applies to HEAD and error responses. Keep an existing unconditional `private` directive, and remove conflicting expiration and intermediary cache directives on protected responses. HTML and rate-limited responses also remain no-store.

Public static responses keep their own cache, representation and ETag policy. Private responses retain their application ETags and range semantics for explicit conditional requests.

## Consequences

The built-in and contributed APIs share the same response policy. Proxy deployments need to preserve it.
