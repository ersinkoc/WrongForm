# ADR 1027 — Route form comment threads

Status: Accepted

## Context

Form comments can point to an element in the live draft. The comment thread and draft are copied together during a database move.

## Decision

Read and write comment threads, counts, and creation replay records on the assigned database. Load the comment anchor from its assigned draft. Check membership and workspace access and resolve author display names on the primary.

## Consequences

Comment lists and counts reflect the assigned draft and its threads. Existing reply, resolution, and retry behavior continues after a database move.
