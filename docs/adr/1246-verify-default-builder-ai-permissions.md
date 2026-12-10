# ADR 1246 — Verify default builder AI permissions

Status: Accepted

## Context

Builder AI proposals and private conversation history rely on organization,
workspace, and member permissions. Existing feature tests cover individual
access cases.

## Decision

Exercise the ten builder AI operations in two organizations with all five
default roles. Use fixed responses from an in-process model fixture. Check
that a member cannot access another member's conversation and that proposals
leave saved drafts and templates untouched.

## Consequences

The packaged OpenAPI report links these operations to the same PostgreSQL
role matrix and conversation ownership checks.
