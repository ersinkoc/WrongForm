# ADR 1186 — Limit packaged browser static file types

Status: Accepted

## Context

The administration and respondent static loaders used MIME recognition to decide which files to serve. MIME recognition also accepts files such as JSON diagnostics, TypeScript source and plaintext logs if they are copied into a browser build directory.

## Decision

Use an explicit extension list for both static loaders. The distribution serves JavaScript, CSS, WebAssembly, images and fonts. The document loaders continue to handle HTML separately. A file outside the list is absent from the static manifest, even when the MIME registry recognizes it.

## Consequences

Serving a new asset format requires a change to the list and its tests. The browser builds can still fetch their scripts, styles, icons, fonts and WebAssembly through the existing routes.
