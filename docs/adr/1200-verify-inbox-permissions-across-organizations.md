# ADR 1200 — Verify inbox permissions across organizations

Status: Accepted

## Context

The default-role contract already exercises form reads and organization settings for five roles in two organizations. Inbox routes have separate permission checks for protected values, metadata, notes and export jobs.

## Decision

Extend the same PostgreSQL contract with a published form, an encrypted response and export jobs in each organization. Use real account sessions scoped to each organization and explicit expectations from the documented default roles. Verify response list and detail, sensitive-value visibility, metadata updates, notes, export history and requester-owned export status. Assert persisted state after authorized and denied writes.

## Consequences

The existing PostgreSQL CI suite verifies these routes using isolated fixtures and the application database role. Wider authorization coverage remains part of the Phase 7 exit criteria.
