# ADR 1104 — Route workflow member email and daily digests

Status: Accepted

## Context

An assigned database owns workflow subjects and their notification batches. The primary owns member identity, channel preferences and SMTP configuration.

## Decision

Resolve tasks, runs and digest content in the assigned database. Verify the recipient, current workspace, assignment and channel preferences on the primary before sending. Store digest items with the workflow content through the scoped platform recipient path and let the current target dispatch its own batches.

## Consequences

The existing email and daily digest choices work with either placement. Addresses and SMTP settings stay on the primary. Retained batches at an old placement are not sent.
