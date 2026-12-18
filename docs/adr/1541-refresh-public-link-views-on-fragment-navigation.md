# ADR 1541 — Refresh public link views on fragment navigation

Status: Accepted

## Context

The tracking and external approval entry points read their proof from
the URL fragment. Same-document navigation and browser history can
change that fragment without starting the runtime again. The previous
view could remain active under the new address.

## Decision

Subscribe to fragment navigation on the two proof-based routes. Remount
the page with the current proof so the prior view, pending reads, and
local approval input are cleared. Use the existing read request and
require explicit user action for any submission or recovery email.

## Consequences

Back and forward navigation show the view for the current address.
Legacy path links retain their current entry points.
