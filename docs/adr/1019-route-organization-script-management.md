# ADR 1019 — Route organization script management

Status: Accepted

## Context

Form publication and preview use scripts from the assigned database. Organization administrators need to manage those same versions.

## Decision

Use the assigned database for script drafts, history, activation and the creation replay record. Resolve session and organization permissions on the primary and append source-free audit records to its chain. Keep the existing revision, validation and rate-limit checks.

## Consequences

An administrator sees the versions used by forms on the assigned database. A new draft leaves the active version in place until its explicit activation succeeds.
