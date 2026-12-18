# ADR 1512 — Verify candidate security reports

Status: Accepted

## Context

The candidate check reads main CI status and the Phase 7 checklist. CI has
separate production advisory, passive HTTP and OpenAPI authorization reports.

## Decision

Bind those three reports to the commit and workflow run that produced them.
Check the production advisory threshold, the packaged passive coverage and
the authorization matrix evidence when reviewing a candidate. Record each
result separately. Missing or mismatched reports leave the source gate open.

## Consequences

Candidates retain the numerical results of all three checks. The Phase 7
exit checklist and installation-specific ASVS evidence still apply.
