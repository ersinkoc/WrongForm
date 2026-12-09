# ADR 1151 — Validate extensions on typed private uploads

Status: Accepted

## Context

The fixed-format image, PDF and DOCX routes validate the declared media type against the file bytes. An unrecognized or missing extension can still pass that check. The operations documentation also lacks a single inventory of upload limits and handling.

## Decision

Require a known extension whose mapped media type exactly matches the detected bytes on fixed-format private routes. Keep case-insensitive extensions and the existing JPEG extension aliases. Apply the check at the common image and document upload readers before storage. Document binary routes and structured imports, their size limits, and their download or processing paths.

## Consequences

Callers supply the matching suffix in `X-WF-Filename`. Existing attachments retain their saved names. General respondent fields still apply the form's configured accept rules and allow unknown formats as private opaque downloads where permitted.
