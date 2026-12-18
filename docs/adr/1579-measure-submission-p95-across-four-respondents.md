# ADR 1579 — Measure submission P95 across four respondents

Status: Accepted

## Context

With twelve measurements, nearest-rank P95 is the slowest request. The
single-client fixture also shares its request budget with the rate-limit test.

## Decision

Warm up four synthetic respondents with independent fixture addresses. Collect
fifteen fresh submissions from each in round-robin order and confirm their
responses were stored. Retain all sixty durations and recompute nearest-rank
P95 with the existing 300 ms limit. Separately exercise the first client's
unchanged production request limit.

## Consequences

The report measures the intended percentile across more than one session.
Older candidate reports keep their original twelve-sample contract. Candidates
with the new task completed require the expanded report.
