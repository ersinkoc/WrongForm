# ADR 1434 — Index npm plugin releases

Status: Accepted

## Context

The directory already reports workspace conformance. npm releases need a separate source of versioned metadata and evidence for a provenance badge.

## Decision

Search the existing public npm registry for the `wrongform-plugin` keyword and read exact release metadata. Verify the advertised SHA-512 before reading the bounded archive's distribution manifest without installing the package. Display only parsed manifest fields and link to the exact npm release.

Use npm's signature auditor against a temporary inventory of package names and versions. Grant the provenance badge only for an accepted SLSA build attestation whose signed digest matches the registry release under review. Treat publication attestations and registry signatures separately from build provenance.

## Consequences

The nightly artifact contains separate npm and workspace views. A partial registry response is visible in the npm view. Community runtime conformance and public site deployment remain separate from package discovery.
