# ADR 1433 — Build the workspace plugin directory

Status: Accepted

## Context

The four extension examples are available. The project needs a browseable catalog and repeatable compatibility evidence from the same package distributions.

## Decision

Generate the workspace catalog from built first-party manifests. Run the existing distribution integrity and conformance checker in a separate process for each package. Record every outcome with the kernel version and check time. Produce a static catalog, including failed results, and fail the verification command if a package fails.

Build the React directory with the shared UI and publish a build artifact in a read-only nightly GitHub workflow. The TOTP conformance fixture supplies a registration-only host facade. Every operation on it fails on invocation, and the normal kernel permission checks still apply.

## Consequences

The artifact can be served by any static host. npm discovery, registry provenance and publication remain part of the parent directory task.
