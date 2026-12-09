# ADR 1098 — Prepare the local response key from organization settings

Status: Accepted

## Context

An assigned organization needs an active key on the primary before a public respondent can submit sensitive values. The existing access check only reports key status.

## Decision

Give the current organization manager a separate, authenticated initialization action. The action creates the first wrapped key on the primary under the existing organization key lock. An active key is reused and its version is returned. The first creation records an organization audit entry.

## Consequences

The existing key check remains a read of key availability. The action supports assigned organizations without placing key material on the content database or making public requests responsible for provisioning keys.
