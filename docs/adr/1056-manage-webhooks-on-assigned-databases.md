# ADR 1056 — Manage webhooks on assigned databases

Status: Accepted

## Context

Endpoint registrations and delivery history move together. The installation still authorizes organization members and stores signing secrets on the primary database.

## Decision

Use the verified assignment for endpoint management, form selection, read-only delivery history, and redelivery requests. Read and issue endpoint secrets on the primary database under its existing organization write lock. On assigned creation replay, establish the secret if the endpoint committed before its primary transaction failed.

## Consequences

The endpoint and history continue to follow the organization after a move. A repeated creation returns the same committed secret without storing it in the target database. Delivery execution continues to require the worker for the database that owns the request.
