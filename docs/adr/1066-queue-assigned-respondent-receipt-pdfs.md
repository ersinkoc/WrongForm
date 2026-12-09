# ADR 1066 — Queue assigned respondent receipt PDFs

Status: Accepted

## Context

An assigned participant response and its receipt PDF need to commit together. The installation still owns the PDF provider and the organization's archival defaults.

## Decision

Queue the receipt job and event with the submitted response on the content database. Use primary provider and archival settings when preparing the job. Reuse the response's receipt on an idempotent retry.

## Consequences

The participant sees the PDF option when the current published confirmation and installation settings permit it. The assigned worker produces the PDF and the original session can download it.
