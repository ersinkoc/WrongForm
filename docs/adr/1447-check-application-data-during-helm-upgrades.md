# ADR 1447 — Check application data across Helm upgrades

Status: Accepted

## Context

The Helm rehearsal already measures availability through a rolling update.
The release review also needs evidence that migrated data remains usable.

## Decision

Seed a synthetic organization and short-lived scoped API key inside the
rehearsal's disposable PostgreSQL instance. Before the rollout, create
and publish a form through REST and record one response through an expiring
public link. After all candidate pods are ready, compare the publication
identifier and digest and re-read the first response. Send another response
through the same link and verify both records and the next response number.

Compare the core migration ledgers and record added migration names.
Record the data checks beside the existing image and availability evidence.
Keep the key and fixture values out of the report.

## Consequences

The probe covers real application reads and writes across one migration
and rollout. Release review uses the actual baseline and candidate images.
