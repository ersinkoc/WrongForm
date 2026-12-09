# ADR 1068 — Manage assigned PDF overlay sources

Status: Accepted

## Context

Private overlay sources belong to the form and can move to its assigned database. PDF provider selection and upload policy remain primary.

## Decision

Load and record overlay files on the current form database. Resolve the primary workspace, permissions, providers and enabled upload hooks. Keep existing private storage, idempotency, inspection and scan rules.

## Consequences

The editor previews and publishes against the assigned form's current source files. Upload and scan events stay with the organization data.
