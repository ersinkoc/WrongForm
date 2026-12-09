# ADR 0952 — Use the local response key provider

Status: Accepted

## Context

The installation needs to wrap and unwrap organization response keys while preserving existing encrypted responses.

## Decision

Use the packaged `kms-local` provider with the installation master key. The installation owner selected the local provider as the supported scope. Keep the existing key envelope format and the organization-scoped key check.

## Consequences

The PostgreSQL records and key versions remain compatible across upgrades. The installation master key must be included in protected backups.
