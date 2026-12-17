# ADR 1415 — Edit dashboard grid with pointer and keyboard

Status: Accepted

## Context

Dashboard placement was automatic. Owners need to arrange and resize existing cards before saving.

## Decision

Use the existing DragKit React adapter for pointer movement. The layout dialog also offers arrow-key movement and explicit size controls. Snap to whole cells, apply the same bounds and collision rules to every edit, and keep changes local until Save. Submit with the existing ETag. Preserve unsaved placement after a conflict until the owner reloads explicitly.

## Consequences

Layout editing works without a pointing device. Readers continue to receive the saved layout. Widget sources and configuration use the same validated definitions during layout edits.
