# ADR 1228 — Verify default integration permissions

Status: Accepted

## Context

Existing webhook and plugin integration tests use selected grants. The Phase 7
gate also needs evidence for the five built-in roles in two organizations.
Delivery detail reported HTTP 500 for an out-of-scope delivery because its
error code omitted the shared `.not_found` suffix.

## Decision

Use the real PostgreSQL roles and HTTP routes to verify organization-scoped
webhook management, delivery history and replay, and tenant plugin management.
Assert that only owners and admins among the default roles can perform these
operations. Use local fixtures and leave webhook delivery workers disabled.
Use `webhook.delivery.not_found` for both detail and replay when the scoped
delivery lookup finds no record.

## Consequences

The report records the tested operations. Signing keys, delivery payloads,
plugin secret values and the other organization's configuration stay private.
