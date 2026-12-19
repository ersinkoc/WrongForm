# ADR 1612 — Align the PDF cancellation test budget

Status: Accepted

## Context

The hosted source suite reached Vitest's default five-second limit while
checking cancellation and recovery with a real Chromium process.
Adjacent real-renderer tests set their own harness budgets.

## Decision

Allow fifteen seconds for the cancellation integration test. Continue
to require the expired PDF request to return 504, the next request to
produce a PDF, and every Chromium context to close.

## Consequences

The harness budget does not affect request deadlines, renderer queue
limits, or the release performance checks.
