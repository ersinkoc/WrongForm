# ADR 1648 — Bind publication review to the saved revision

Status: Accepted

## Context

A collaborator can change response retention while the publication dialog is open. An interrupted publication still represents the original request, even as the editor receives newer settings.

## Decision

Capture the saved revision and retention summary together when the publication review starts. An interrupted request retains its review, notes and idempotency key. For a stale review, offer an explicit review of the latest saved revision after synchronization. Keep the notes and require a separate publish action.

## Consequences

The summary matches the revision being published or retried. The server still enforces the saved revision and the existing response retention policy.
