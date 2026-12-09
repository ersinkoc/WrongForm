# ADR 1082 — Export assigned privacy archives

Status: Accepted

## Context

Personal data request records and their response data move to a dedicated database. Actor permissions, encryption keys, address secrets, and sensitive access audit records remain on the primary.

## Decision

Reserve a request ID and commit the encrypted address on the primary. Create the request and its event once on the current content target. A retry reuses the reserved ID. Keep the shared path atomic. Prepare, generate and serve the export from the assigned target, resolving actor permissions, provider selection, decryption and sensitive access audit on the primary.

## Consequences

The archive reflects the assigned data and keeps the existing access rules and seven-day expiry. The worker rechecks placement, the current permission and the erasure revision before publication.
