# ADR 1093 — Route private digitization source uploads

Status: Accepted

## Context

The source file, scan state and idempotency record belong to a workspace whose content may live on an assigned database.

## Decision

Resolve current permissions and workspace availability on the primary. Route PDF, DOCX and image file rows, creation receipts and scan events to the workspace's current content target. Source status reads use the same placement and existing ownership rules.

## Consequences

The upload contract and existing scan and storage policies stay in force. The primary continues to provide identity and workspace authority.
