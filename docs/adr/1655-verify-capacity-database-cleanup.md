# ADR 1655 — Verify capacity database cleanup

Status: Accepted

## Context

The capacity rehearsal creates a disposable Docker container and volume.
A full rehearsal can leave roughly 101 GB on disk when removal fails.
The cleanup trap ignored both removal results.

## Decision

Record the container ID before starting PostgreSQL. Remove the rehearsal
container and volume before writing the verification report. Try both
removals and fail the run if either fails. On early exit or interruption,
the existing trap attempts the same cleanup.

## Consequences

Operators can recover raw measurements from a failed run and identify its
resources from the cleanup diagnostics. Release acceptance still requires
a successful full run and candidate-bound measurements.
