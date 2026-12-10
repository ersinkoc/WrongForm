# ADR 1241 — Verify default form library permissions

Status: Accepted

## Context

The form library, draft checker and builder catalogue need form read access.
Managing reusable blocks requires a separate permission.

## Decision

Exercise form and workspace discovery, system and organization templates,
catalogue contents and draft checks with five roles in two organizations.
Check block creation, version history and archiving for the authorized roles.

## Consequences

The report records the distinct read and management rules for eleven operations.
