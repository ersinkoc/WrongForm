# ADR 1205 — Record respondent authorization evidence

Status: Accepted

## Context

Public form routes use several distinct credentials and publication checks. The release report needs evidence for the boundaries exercised by the existing HTTP integration tests.

## Decision

Map public form links, respondent sessions, drafts, verification, field options, uploads, attachments and receipt documents to their passing HTTP scenarios. Record token redemption and session rotation separately from ordinary session access. Verify that per-upload OPTIONS returns only protocol capabilities without revealing upload state.

## Consequences

The report describes exercised request boundaries and leaves unverified operations visible. Upload state remains scoped to the owning session.
