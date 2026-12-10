# ADR 1187 — Document data protection levels and evidence

Status: Accepted

## Context

The self-hosted release has data protection controls across identity, form processing, storage, integrations and audit. Their applicability to the original records and derived copies was documented separately.

## Decision

Document public, confidential and restricted data for the bundled product. Classify encoded data, derived output and backups by their readable content. Record storage, integrity, access, retention and logging requirements at each level, with evidence and responsibilities for external services. Track ASVS requirements that need additional evidence or deployment controls as open.

## Consequences

Installations can use the inventory to configure storage, retention and integrations. A new built-in data flow or destination requires reviewing its inventory entry and evidence. Tenant-created forms and independently managed systems need their own assessment.
