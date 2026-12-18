# ADR 1536 — Conceal management during direct sign-out

Status: Accepted

## Context

The management shell and organization chooser expose a direct sign-out
action. The previous page remained visible while the request was pending
or after the request failed.

## Decision

Keep the direct action and show a dedicated status screen as soon as
sign-out starts. Hide the previous view and its open overlays from both
the screen and assistive technology while the status screen is active.
A failed request offers retry or an explicit return to the mounted page.
Successful sign-out follows the existing sign-in and tab notification flow.

## Consequences

An unconfirmed response keeps private content concealed until the user
chooses to return. Returning preserves local page state.
