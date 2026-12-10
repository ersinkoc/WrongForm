# ADR 1229 — Verify default organization policy permissions

Status: Accepted

## Context

The security settings, general settings and usage routes require different
organization permissions. Their default role behavior needs release evidence.

## Decision

Exercise the routes with all five default roles in two PostgreSQL
organizations. Owners can read and write security policies and general
settings. Admins can read general settings and usage. Reject policy revision
tags from the other organization and verify the stored settings independently.

## Consequences

The authorization report records the covered routes. SSO and MFA provider
readiness remain covered by their own integration tests.
