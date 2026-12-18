# ADR 1593 — Retry admin runtime modules

Status: Accepted

## Context

Published form previews and response editors can retry failed loads in the
same page. A failed runtime bundle import is cached by the browser for that
document. A later retry can fail after the asset server recovers.

## Decision

Check runtime asset availability with HEAD before importing the URL or
specifier from the existing trusted source. Pass through the abort signal.
Keep the saved publication lock and the existing retry controls.

## Consequences

Temporary asset errors reported by HEAD can recover without a navigation.
Only the existing runtime URLs declared by the server are requested.
