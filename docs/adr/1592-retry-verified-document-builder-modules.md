# ADR 1592 — Retry verified document builder modules

Status: Accepted

## Context

The PDF designer and placement editor import their builder module directly.
A temporary asset failure can enter the browser's module cache and make the
same-page retry fail after the asset is available again.

## Decision

Use the existing verified builder-module loader for document editors and
PDF element inspectors. Check the content-addressed URL with HEAD before
importing it. Keep the existing editor retry controls and optional inspector
fallback.

## Consequences

Temporary asset unavailability is reported before module import. The
user can retry in the same management document when the asset returns.
Both editor loading and tenant contribution selection use the verified map.
