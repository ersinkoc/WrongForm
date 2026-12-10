# ADR 1207 — Record organization settings authorization evidence

Status: Accepted

## Context

Organization settings and workspace source files mix session permissions, revision checks and tenant-scoped data. The release report needs evidence for the boundaries exercised by live HTTP scenarios.

## Decision

Map organization settings, session and network policies, retention, legal holds, encryption keys, mail, scripts, workspace sources and member notifications to their passing integration scenarios. Verify that an existing session loses access to saved script history and source when its organization management permission is revoked.

## Consequences

The report records permission, tenant placement and member ownership checks by operation. Shared and assigned storage scenarios retain separate identifiers where both run.
