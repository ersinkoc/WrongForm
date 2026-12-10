# ADR 1264 — Require public capability evidence in CI

Status: Accepted

## Context

The packaged authorization report requires matrices for organization,
platform and directory operations. Dedicated two-organization evidence now
also exists for the public form, file and document capability routes.

## Decision

Require operation-specific matrix evidence for public API routes, signed
private files and the public document verification page. The form-scoped
proof-of-work challenge retains its existing operation evidence while
its two-organization coverage is pending.

## Consequences

A general feature test alone cannot satisfy the scoped public capability
gate. Other public document and sign-in protocols keep their current
evidence requirements.
