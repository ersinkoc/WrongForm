# ADR 1529 — Show AI form layout choices inline

Status: Accepted

## Context

AI form creation offers two layouts. The second of two consecutive
popups adds a hidden step. One production Chromium run could not open
that popup immediately after choosing the language.

## Decision

Show both layouts in a named radio group. Keep the existing language
selector. Keyboard users can move from it to the checked layout and use
the arrow keys to select the other layout.

## Consequences

The current layout and both choices are visible at 390 pixels. The
selected layout retains the existing AI request and proposal behavior.
