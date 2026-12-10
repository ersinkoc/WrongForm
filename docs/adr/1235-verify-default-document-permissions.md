# ADR 1235 — Verify default PDF template and document permissions

Status: Accepted

## Context

Editing a PDF template and generating a PDF from response data require
different permissions. Job status also depends on the requesting identity.

## Decision

Exercise template versions, sample and response previews, document generation,
regeneration, job status and revocation with all five default roles in two
PostgreSQL organizations. Use local document fixtures and a test renderer.

## Consequences

The report records template and response permissions separately. Editors can
design sample templates. Reviewers can generate authorized PDFs. Only owners
and admins among the default roles can revoke documents. Other requesters and
other organizations cannot inspect a generation job.
