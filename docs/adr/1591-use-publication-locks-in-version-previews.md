# ADR 1591 — Use publication locks in version previews

Status: Accepted. Amended for built-in plugins by [ADR 1678](1678-run-publications-on-compatible-built-in-plugins.md).

## Context

The version comparison shows two immutable published schemas. It currently
renders both with the active editor registry, even when a publication
recorded a different plugin version.

## Decision

Read the verified editor module map once and build a runtime registry for
each publication from entries that match its saved plugin lock. Use the
existing unavailable-preview state when a saved schema requires a
contribution absent from the matching registry.

## Consequences

The comparison only renders a saved schema with matching plugin modules
available to the organization. The other preview and the structural diff
remain available when one publication cannot be rendered.
