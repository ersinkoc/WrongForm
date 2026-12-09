# ADR 1012 — Reference primary attachment keys from assigned databases

Status: Accepted

## Context

The primary remains the authority for encryption keys after an organization moves to a dedicated database. Its attachments still need a foreign key for the version used to encrypt them.

## Decision

Require an available primary key before accepting bytes for a protected attachment on a dedicated database. At completion, the scoped writer verifies the key on the primary and records only its version in the active, verified physical target. The target accepts the reference for that organization through its existing file foreign key. Application writes on shared databases still require a local key. The target application role has read-only access to reference rows.

## Consequences

Protected storage uses the same ciphertext format and reads by key version from the primary. Retried requests can reuse references. The dedicated database carries no wrapped encryption keys.
