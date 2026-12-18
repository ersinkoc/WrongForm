# ADR 1586 — Prove Compose installation volume access

Status: Accepted

## Context

The Compose smoke test checks private file modes inside the application.
File modes alone do not identify which services can mount installation
secrets or modify their volumes.

## Decision

Inspect the deployed containers before and after recreation. Confirm that
only the credentials and bootstrap services can write the installation
volume and only the credentials service can write the PostgreSQL password
volume. Verify each permitted reader mounts the same named volume at its
expected destination. Keep the report free of configuration and file contents.

## Consequences

The packaged deployment test detects an extra service mount, a writable mount
on an expected reader or a different volume mounted as the expected path.
External secret stores and operator-defined mounts need separate evidence.
