# ADR 1475 — Bind plugin compatibility to the release candidate

Status: Accepted

## Context

The release checklist requires a first-party compatibility matrix for the candidate. The directory workflow produces a matrix independently of main CI and can run on a different commit.

## Decision

The directory workflow records the commit, run ID and catalog digest. Candidate acceptance checks the latest matching main directory run, verifies the catalog bytes, and compares the kernel version and every first-party package identity against the candidate tree. Every first-party package must pass conformance.

## Consequences

The scheduled or manually dispatched directory run can supply candidate evidence. The published release still links the public directory and matrix.
