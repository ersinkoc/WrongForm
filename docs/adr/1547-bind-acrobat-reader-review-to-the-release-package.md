# ADR 1547 — Bind the Acrobat Reader review to the release package

Status: Accepted

## Context

The automated PAdES package checks its PDF and certificate digests. The release checklist also requires a human Acrobat Reader review, whose result needs to identify the exact bytes reviewed.

## Decision

Keep the Reader review as a separate JSON record. Verify its candidate commit, CI run, manifest SHA-256, observation time, and the certificate fingerprints observed in Reader. Require positive B-B and B-T integrity, trust, and appearance observations, a valid B-T timestamp, and rejection of both altered examples. Leave the existing automated package check available independently.

## Consequences

The verifier can reject a result from a different package or an incomplete review. The record remains an operator attestation, and the release still requires real Acrobat Reader observations.
