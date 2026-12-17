# ADR 1435 — Audit community plugins offline

Status: Accepted

## Context

The directory can discover npm distributions and verify their provenance. Runtime conformance requires loading their JavaScript.

## Decision

Run the existing registration and conformance checker in a fresh Docker container for each verified npm archive. Mount only the supplied archive and trusted checker dependencies prepared from the frozen workspace lockfile. Preparation may fetch registry metadata for pnpm's dependency checks when the runner cache is empty. Disable networking and privilege escalation, drop capabilities, run as a non-root user and enforce memory, process and time limits. Copy only expected manifest and bundle members, verify their hashes and validate any exported configuration schema before running setup.

Report observed conformance separately from npm provenance. The nightly job enables community checks. A runner that cannot launch a check records it as untested and preserves the catalog for diagnosis.

## Consequences

The application and installer retain their current trust rules. A passing conformance check records fixture behavior under the selected SDK and does not approve installation.
