# ADR 1238 — Verify default digitization permissions

Status: Accepted

## Context

Digitization sources belong to a workspace. Job status, progress and an
applied form's PDF overlay also depend on the requesting identity.

## Decision

Verify source uploads and metadata for PDF, images and DOCX in two organizations
with the five default roles. Check queue admission, current permissions and requester
ownership of job status, progress and PDF overlay preparation. Use a fixed completed
proposal for the overlay. Existing worker tests verify proposal execution separately.

## Consequences

The OpenAPI report identifies eleven digitization operations with default-role evidence.
