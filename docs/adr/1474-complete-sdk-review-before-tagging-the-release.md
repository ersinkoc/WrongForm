# ADR 1474 — Complete SDK review before tagging the release

Status: Accepted

## Context

The candidate check requires the SDK review to be complete. Its phase task also requires the 1.0.0 release tag, which the release checklist verifies against the accepted candidate.

## Decision

Complete the SDK source review using the declaration comparison and verified candidate archives. During publication, verify that the 1.0.0 tag points to the accepted candidate commit and record the tag, release notes and published artifact digests in the release checklist.

## Consequences

The SDK review can finish before the release tag exists. The published release still requires the tag, signed images and npm package checks.
