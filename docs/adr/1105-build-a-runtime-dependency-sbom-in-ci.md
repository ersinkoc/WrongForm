# ADR 1105 — Build a runtime dependency SBOM in CI

Status: Accepted

## Context

Operators need a dependency inventory for each built revision. WrongForm pins pnpm and uses its workspace lockfile.

## Decision

Use the pinned package manager to produce a CycloneDX application SBOM from the production graphs of the deployment, administration frontend, form runtime and PDF renderer. Publish the JSON artifact from CI for the checked-out revision.

## Consequences

The inventory follows the same dependency inputs on local builds and CI. The artifact records direct and transitive application packages.
