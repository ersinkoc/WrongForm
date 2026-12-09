# ADR 1124 — Verify signed image archives in CI

Status: Accepted

## Context

ADR 1112 defines the offline archive signature. Running its smoke check locally leaves image and tooling changes unverified by the deployment check.

## Decision

Run the existing signature smoke check in required Docker Compose CI. Reuse its application image and build the production PDF renderer. Download Cosign 3.1.6 for the runner architecture and verify the binary against the pinned SHA-256 digest before running it. The smoke check generates a temporary key, verifies the archive, and checks rejection of changes to the archive and manifest.

## Consequences

The CI job requires no release signing credentials. Operators still sign the archives they distribute with their own trusted key.
