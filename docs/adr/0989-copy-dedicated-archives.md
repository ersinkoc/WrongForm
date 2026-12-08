# ADR 0989 — Copy tenant archive and delivery records

Status: Accepted

## Context

Document templates and their versions refer to organization files. Documents, export jobs and privacy requests can also refer to completed files or pending work. A revoked document can remain in PostgreSQL while response retention processes its deleted file.

## Decision

`copy-archives --offline` copies document templates and versions, documents and render jobs, export schedules and jobs, and privacy requests and erasure targets. The reserved target must already hold the referenced forms, responses, workflows and files. Only a scoped platform copy can restore a revoked document whose matching file has been marked deleted. The tenant, response, template and file relationships are still validated.

## Consequences

The target commits the archive records together. Existing work keeps its identifiers and delivery state. The command does not render documents, issue downloads, send messages or perform erasure.
