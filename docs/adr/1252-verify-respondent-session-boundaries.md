# ADR 1252 — Verify respondent session boundaries

Status: Accepted

## Context

Public links open a respondent session. Drafts, locale changes,
validation, private options and submissions require that session's proof.

## Decision

Open HTTP sessions on published forms with the same slug in two
organizations. Verify each session's publication, draft and options. Check
that a separate session from either organization or an authenticated
management account cannot act on the target session.

## Consequences

The report records the public bootstrap and session proof boundaries for
eight operations. Attachment, resume-link and receipt proofs have their
own acceptance scenarios.
