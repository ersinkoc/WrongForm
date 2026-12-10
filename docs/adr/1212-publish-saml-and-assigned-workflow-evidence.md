# ADR 1212 — Publish SAML and assigned workflow evidence

Status: Accepted

## Context

The SAML integration requires Keycloak, and the assigned workflow exercises require a primary database and a dedicated target. The regular PostgreSQL shards skip these specialized fixtures.

## Decision

Collect each specialized Vitest report from its own CI job. Match results by source, file and title. Require passing results from the dedicated database and Keycloak runs before publishing the unified report.

## Consequences

The report can name the exercised SAML and assigned workflow operations. The independent Phase 7 cross-organization authorization gate remains separate.
