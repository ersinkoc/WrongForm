# ADR 1245 — Verify default AI settings and personal TOTP permissions

Status: Accepted

## Context

AI settings and usage reporting are organization-scoped. A member can start
their own authenticator enrollment independently of their organization role.

## Decision

Exercise the six operations with all five default roles in two organizations.
Use a registered AI fixture for the configured connection and real PostgreSQL
usage rows. Use the existing TOTP provider and verify session binding without
logging enrollment secrets.

## Consequences

The role matrix distinguishes owner-only AI actions, administrative reads and
personal enrollment across the five roles.
