# ADR 1565 — Check manual evidence in release candidate review

Status: Accepted

## Context

The 1.0 checklist requires real Stripe and iyzico sandbox evidence
and an Acrobat Reader review. Their separate verifiers already check
the candidate and the observed results.

## Decision

Accept an optional JSON object containing the two sandbox reports and
the Reader review in the candidate checker and its Actions workflow.
Run the existing verifiers against the selected commit and its
verified PAdES package. Record a state for each check in the candidate
report. Successful candidate acceptance requires both the existing
automated gates and all three manual evidence checks.

## Consequences

The checker retains the automated gate result and can report an early
rehearsal while evidence is pending. Operators still run the sandbox
transactions and inspect the PDFs in Reader themselves. The workflow
accepts only the sanitized reports and records the check states.
