# ADR 1042 — Read legal hold history on the assigned database

Status: Accepted

## Context

Tenant database preparation copies legal holds with their forms and responses. The primary database retains organization membership and authorization.

## Decision

Resolve the current tenant session and `gdpr:manage` permission on the primary database. Run list and detail queries on the verified assigned database. Keep reasons private to the detail response.

## Consequences

An administrator sees the hold history for the same forms and responses as the assigned workspace. A hold found only in retained primary rows returns a missing result.
