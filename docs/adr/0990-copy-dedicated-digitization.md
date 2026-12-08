# ADR 0990 — Stage digitization jobs with their source files

Status: Accepted

## Context

Digitization jobs refer to private input files, ordered image pages and optionally the resulting form and its overlay file. Model provider attempts and their usage receipts participate in the atomic reservation and settlement of installation-managed quotas.

## Decision

`copy-digitization --offline` copies jobs and ordered image pages in one transaction on the reserved target after forms and files are staged. Preserve job state, revision, references and structured results. Keep provider attempts and usage receipts beside quota counters on the primary database.

## Consequences

An operator can verify digitization records without contacting a model provider, scheduling work or moving file bytes. Provider reporting and quota settlement remain in the same database transaction.
