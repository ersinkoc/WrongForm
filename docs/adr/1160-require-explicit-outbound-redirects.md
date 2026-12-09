# ADR 1160 — Require explicit outbound redirects

Status: Accepted

## Context

The shared outbound transport checks the destination again at every redirect. A generic SDK caller could still follow redirects automatically even when the caller intended a single request. The bundled callers that use this transport already reject redirects explicitly.

## Decision

The shared transport defaults to `redirect: 'error'`. Callers can request `manual` to inspect the response or `follow` to use the existing five-hop limit and destination, header and body checks.

## Consequences

Plugins that relied on implicit redirects must use the final endpoint or set `redirect: 'follow'` explicitly. Existing network permissions apply at every hop.
