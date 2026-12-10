# ADR 1269 — Require browser document and installation evidence

Status: Accepted

## Context

Public browser documents, static assets and installation endpoints have
different access rules from organization APIs and respondent credentials.

## Decision

Require browser document and asset evidence from their publication, browser
and verified-domain tests. Require first-administrator setup and configured
listener evidence for setup and discovery. Verify distinct form versions
on two verified domains that serve the same public form slug.

## Consequences

Every packaged operation must resolve to an authorization matrix and an
operation-specific passing case. New paths outside known categories fail
the evidence check. The Phase 7 exit criteria continue to apply.
