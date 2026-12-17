# ADR 1376 — Expire aggregated raw analytics

Status: Proposed

## Context

Form reports use daily aggregates. Raw interaction events grow continuously, including on installations that move an organization to an assigned database.

## Decision

Offer installation-level opt-in for a nightly worker that removes raw analytics events after 90 days. Process only complete UTC days before the cutoff whose daily rollups have finished. Preserve events for active sessions and events still needed to calculate a later pending day. Lock each day's rollup record while processing a bounded batch for one organization in its active database.

Keep daily aggregates and their processing state. A resumed or repeated job can continue after a partial batch. Include eligible rows in the default partition and in monthly partitions.

## Consequences

The proposed job permanently removes event rows and requires human approval before implementation. Reports continue to read their daily aggregates.
