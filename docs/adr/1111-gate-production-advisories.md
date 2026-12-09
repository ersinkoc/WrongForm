# ADR 1111 — Gate production dependency advisories

Status: Accepted

## Context

The runtime SBOM records the package versions in a build. Release checks also need to evaluate the production lockfile against current advisories.

## Decision

Run the pinned package manager's production audit in the existing source job. Treat moderate, high, and critical advisories as failures, and attach the JSON report to the same CI run as the SBOM.

## Consequences

The audit queries the configured package registry. CI retains the report for the revision even when the audit returns a failure.
