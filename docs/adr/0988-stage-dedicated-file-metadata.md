# ADR 0988 — Stage private file metadata on a dedicated database

Status: Accepted

## Context

Private file rows refer to respondent sessions, workspaces, upload progress and, when encrypted, a key version. The dedicated database needs valid references while the key store remains authoritative on the primary database.

## Decision

Maintain a tenant-scoped file key reference containing only the tenant ID and version. Synchronize it transactionally with changes to the canonical key identity. File references prevent removal of a key still in use. Normal file writes require the canonical key. The platform role can restore file metadata with a staged reference in the reserved, suspended target during an offline copy.

`copy-files --offline` copies key references, file rows, upload rows and published form media relationships in one target transaction. It preserves storage keys and verification metadata. Object bytes and wrapped keys stay in their configured stores.

## Consequences

The target can hold encrypted file metadata without key material. The read and write authority for live file encryption remains part of dedicated database routing.
