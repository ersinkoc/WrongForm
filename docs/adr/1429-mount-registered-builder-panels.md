# ADR 1429 — Mount registered builder panels

Status: Accepted

## Context

The SDK declares builder panel contributions and the editor already obtains authorized builder modules. The editor has no host for these panels.

## Decision

List enabled plugins that declare a builder panel and provide a verified builder entry in the existing editor catalog. Load panel contributions through the form editor’s existing import map for editors with workspace edit permission.

Render each panel as a tab in its declared left or right area on desktop and in the matching compact drawer. A panel receives a detached form schema, active page, selection and locale. Keep panel render failures inside the selected panel.

## Consequences

The host keeps its draft state and mutation methods. The example plugin demonstrates live page and selection counts with the public SDK.
