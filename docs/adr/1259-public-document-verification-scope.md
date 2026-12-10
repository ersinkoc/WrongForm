# ADR 1259 — Verify public document records across organizations

Status: Accepted

## Context

The installation origin serves the public verification page and JSON API
for independent organization documents.

## Decision

Use two public document codes in the existing receipt and media fixture.
Verify the public projection, digest comparison, code-bound theme logo,
installation origin, and revocation without changing application behavior.

## Consequences

Four verification operations gain two-organization evidence. A valid logo
grant for one code cannot authorize the other logo. Revoking a document
changes its status while its original digest remains comparable.
