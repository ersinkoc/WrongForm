# ADR 1224 — Verify default membership and session administration

Status: Accepted

## Context

Role delegation, member changes and owner-only session controls use different authority checks. Existing integration tests verify their domain workflows.

## Decision

Run the identity administration routes with every default role in two fixture organizations. Verify scoped membership changes, custom role lifecycle, delegation limits and the effect of owner session revocation on a member with access to both organizations.

## Consequences

Release evidence identifies the default role outcomes for organization identity administration.
