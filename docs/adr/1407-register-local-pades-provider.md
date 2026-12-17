# ADR 1407 — Register the local PDF signer

Status: Accepted

## Context

The document worker resolves a versioned signing policy and the built-in signer can open a PKCS#12 identity and sign PDF bytes.

## Decision

Ship `signing-pades` in standard installations as an opt-in tenant plugin. Register `signing-pades/pades-local` with no configuration fields. Store the base64 PKCS#12 archive and its password together in the tenant-scoped `identity` secret as JSON with keys `pkcs12` and `password`. The archive is limited to 44 KiB so base64 and JSON fit the secret request. Use the worker's existing tenant context to retrieve the identity for each signing job.

## Consequences

A credential update replaces the archive and password together. Missing or invalid credentials fail the job before the worker stores a downloadable PDF. The standard plugin setup exposes only secret presence. This provider uses no network permission.
