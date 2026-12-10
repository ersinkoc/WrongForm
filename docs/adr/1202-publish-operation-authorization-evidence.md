# ADR 1202 — Publish operation-level authorization evidence

Status: Accepted

## Context

The packaged OpenAPI document describes each operation's shared authentication gate. Authorization checks for organizations, roles and resources live in separate PostgreSQL tests. A passing job alone cannot show which operations those tests exercised.

## Decision

Join the packaged OpenAPI document with exact file and title matches from the PostgreSQL CI shards. Each mapping lists the operation IDs and the scope tested. Export only the matching case identifiers from test runs. A missing, skipped or duplicate mapped test, or a stale operation ID, fails the evidence job.

Publish one row per documented operation. Rows without mapped tests have an empty evidence list. The report's totals describe observed evidence and do not close the Phase 7 authorization-matrix requirement.

## Consequences

Reviewers can identify authorization coverage gaps from the CI artifact for each revision. Test output, fixture credentials and request or response content are excluded.
