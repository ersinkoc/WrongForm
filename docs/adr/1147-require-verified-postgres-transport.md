# ADR 1147 — Require verified PostgreSQL transport

Status: Accepted

## Context

PostgreSQL pools, notifications and jobs use two Node drivers. Installation backup utilities also connect through libpq. Operators need a shared policy that prevents a missing or weaker URL setting from silently selecting cleartext or unauthenticated TLS.

## Decision

An operator can require a direct PostgreSQL connection URL with one `sslmode=verify-full` and an absolute `sslrootcert` path. Apply the policy before creating pooled, subscription and queue connections. The drivers validate the certificate against the explicit trust file and URL hostname. Backups preserve the same verification settings when invoking libpq. The Helm chart can enable the policy and mount the CA from the installation secret.

## Consequences

Installation, primary, read and assigned database URLs follow the same policy within an opted-in process. The default development and base Compose configurations retain their existing PostgreSQL connection policy.
