# ADR 1432 — Render registered dashboard widgets

Status: Accepted

## Context

The dashboard data API runs registered widget queries. The editor offers fixed analytics widgets and has no client host for independently installed widget contributions.

## Decision

List ready, tenant-enabled widget providers with a verified builder entry in the dashboard widget catalog. Resolve the namespaced component and optional configuration inspector from that entry. Save through the existing dashboard owner and revision checks, and validate configuration against the registered server schema.

A custom query can return an extension result with a bounded JSON payload and plain-text title and summary. The component receives the saved configuration, data and locale. Use the plain text in printable reports and when a client component fails.

## Consequences

The example contributes a configurable note. Existing analytics widgets use their existing result views and retain current source permissions. Custom queries receive the existing tenant-bound data facades.
