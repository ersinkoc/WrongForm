# ADR 1240 — Verify default domain and workspace permissions

Status: Accepted

## Context

Domain and workspace administration extend beyond organization security settings.
Each management operation must use the active organization's resources.

## Decision

Extend the PostgreSQL organization policy test with two domain and workspace
lifecycles exercised by all five default roles. Use a controlled DNS proof
callback to verify that domain proof access and verification stay scoped.
Check workspace creation, renaming, archiving and delegation.

## Consequences

The OpenAPI report records default-role evidence for the ten additional operations.
