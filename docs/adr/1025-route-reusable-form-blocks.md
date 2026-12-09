# ADR 1025 — Route reusable form blocks

Status: Accepted

## Context

The form editor resolves reusable blocks from the organization’s assigned database. The library used to manage those blocks needs the same placement.

## Decision

Check organization membership and block management permission on the primary. Read and write the library, block versions, and creation replay record on the assigned database.

## Consequences

The library and editor use the same versions. Existing revision conflicts, archives, and immutable historical fragments continue to work after placement changes.
