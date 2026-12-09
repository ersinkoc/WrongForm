# ADR 1055 — Manage private documents on assigned databases

Status: Accepted

## Context

A copied document can be revoked while its original row still exists on the primary database. Management requests need the same current validity as public verification.

## Decision

Route archived response PDF metadata, preview, signed downloads, and revocation to the assigned content database. Check current membership, workspace, and PDF provider on the primary database. Keep revocation audit on the primary database and correlate it with the event committed on the assigned database.

## Consequences

The original row cannot grant access after revocation or permission changes. The document list reports availability using the current generation path. Assigned generation is specified in ADR 1065.
