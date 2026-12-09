# ADR 1150 — Exclude first-party tests from runtime images

Status: Accepted

## Context

The production application contains the JavaScript SDK for its server-side consumers. The SDK package includes the source tree and three tests when it is copied without a file allowlist.

## Decision

Publish only the SDK's compiled output and standard package metadata. Check the first-party application and package paths in both production images for tests before signing the distribution archive, alongside the existing source-control metadata check.

## Consequences

Workspace source tests remain runnable. The package check covers first-party content and leaves third-party package contents to their upstream maintainers. Intentional runtime assets such as the UI token stylesheet continue to ship.
