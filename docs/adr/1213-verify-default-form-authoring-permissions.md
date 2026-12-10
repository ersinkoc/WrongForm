# ADR 1213 — Verify default form authoring permissions

Status: Accepted

## Context

The role regression fixture verifies inbox and management permissions in two organizations. Form authoring has its own read, write, comment and link permissions.

## Decision

Use the same two synthetic organizations and the five existing default roles to verify draft reads and writes, version reads, comment creation and access-link listing through the application adapter. Keep scenario expectations explicit and verify published and persisted draft revisions independently.

## Consequences

The release evidence includes concrete role and organization results for form authoring. The broader Phase 7 matrix remains tracked by its exit criteria.
