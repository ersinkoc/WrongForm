# ADR 1253 — Verify respondent file boundaries

Status: Accepted

## Context

Resumable upload operations use the respondent proof. A completed
attachment can be read through a separately scoped download grant.

## Decision

Exercise uploads and downloads in two organizations with distinct bytes in
private storage. Verify public protocol discovery, upload ownership,
attachment grants, and signed GET and HEAD requests. Check that removing
the attachment blocks its previously issued grant.

## Consequences

The report links ten public file operations to the same organization,
respondent and file scope checks.
