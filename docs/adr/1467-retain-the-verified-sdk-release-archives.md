# ADR 1467 — Retain the verified SDK release archives

Status: Accepted

## Context

Main CI checks the three 1.0 SDK tarballs with an isolated consumer, then discards them. Reviewers need the exact tested bytes for release preparation.

## Decision

Retain the three tarballs from the main push check with a manifest containing the 1.0.0 version, commit SHA, CI run ID and archive SHA-256 digests. The release candidate workflow downloads that artifact from the selected CI run and verifies the manifest and all three digests. Record the verified digests in the candidate report.

## Consequences

Candidate reviewers can use the same archives that passed the independent consumer check. Missing or changed evidence blocks the candidate. Publication remains subject to the 1.0 release checklist.
