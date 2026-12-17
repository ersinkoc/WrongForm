# ADR 1412 — Manage and share analytics dashboards

Status: Accepted

## Context

Dashboard definitions are stored with tenant isolation. The editor needs endpoints for revisioned changes and for discovering dashboards visible to the current manager.

## Decision

Require an active organization session with `analytics:manage` for dashboard management. Creators can edit their own dashboards. Other managers can read a dashboard shared with the organization or with their current role. Resolve current role membership, eligible workspace IDs and sharing targets against the primary authority. Use the tenant content transaction for dashboard definitions and creation replay. Require the current ETag for a full-definition PATCH.

## Consequences

Editing a sharing rule changes subsequent reads. New or modified widget configurations reference registered, enabled contributions. Removing a widget from a definition or replacing its configuration uses the versioned edit path. Dashboard removal and scheduled delivery have separate contracts.
