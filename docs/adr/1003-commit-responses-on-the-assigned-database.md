# ADR 1003 — Commit responses on the assigned database

Status: Accepted

## Context

A respondent can start and reopen a session on the tenant's assigned database. Submission validation and retry handling must use the same pinned form and content records.

## Decision

Resolve the session on the assigned database for validation and final submission. Read the tenant timezone, effective plugin state, and protection keys on the primary. A protected response on a dedicated target uses a previously committed key. Read pinned scripts, datasets, and file state from the assigned database. Commit the response, sequence number, link usage, idempotency receipt, and outbox event together on that database.

## Consequences

Repeating a successful submission returns the same receipt. The existing submitted-draft removal runs in the response transaction on the assigned database. The retained source copy cannot accept a second submission.
