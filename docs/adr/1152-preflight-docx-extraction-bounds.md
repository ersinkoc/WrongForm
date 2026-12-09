# ADR 1152 — Check DOCX extraction bounds before storage

Status: Accepted

## Context

The DOCX worker limits archive entry count and inflates only the main document XML. Typed uploads can currently store an archive whose advertised main part exceeds that worker limit.

## Decision

Use the existing ZIP directory ceilings and the same main-part bounds for typed upload and extraction. Require one main document entry and a content-types entry. Check the main entry's declared size, compression method, flags and range before accepting it. The worker also validates the local header and checksum and bounds actual inflation. General respondent archives are opaque attachments and use their existing acceptance policy.

## Consequences

Typed DOCX uploads that cannot be read within the worker budget return an upload validation error before storage and quarantine. Older stored files and response attachments are checked at extraction time.
