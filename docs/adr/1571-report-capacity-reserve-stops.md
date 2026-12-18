# ADR 1571 — Report capacity reserve stops

Status: Accepted

## Context

The capacity fixture can stop below its disk reserve before the first
write or between projections. In those cases the report was missing
or still described seeding.

## Decision

Write an insufficient-disk report before aborting on the reserve check.
Record the mode, inserted and target counts, available space and
reserve without querying or writing to the database after the check.
Recognize the stop in either rehearsal mode.

## Consequences

The uploaded record explains why the run stopped. Full acceptance still
requires measurements from a complete, candidate-bound full rehearsal.
