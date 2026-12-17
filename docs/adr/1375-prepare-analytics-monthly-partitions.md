# ADR 1375 — Prepare analytics monthly partitions

Status: Accepted

## Context

Analytics installs a finite set of monthly event partitions. The default partition keeps ingestion available if an installation misses maintenance.

## Decision

Prepare the next three UTC months nightly on the shared database and each active assigned database. A fixed, platform-only function serializes creation in each database. New partitions inherit the event indexes and enforce tenant row-level security. Direct table access stays restricted.

Use bounded locks and execution time. If default-partition events overlap a month, leave those events in place, report the skipped month and still prepare later months.

## Consequences

Routine partition creation preserves all event and summary rows. Raw-event retention requires a separate decision and implementation.
