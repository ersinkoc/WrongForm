# ADR 1112 — Sign self-hosted image archives

Status: Accepted

## Context

Operators can transfer the application and PDF renderer images to a self-hosted installation as a Docker archive. A detached signature can establish the archive's origin using an operator-controlled public key.

## Decision

Sign the SHA-256 manifest of the Docker archive with Cosign and a self-managed key. Verify the manifest with the trusted public key, then verify the archive bytes before loading the images. The signing configuration contains an empty list of online services.

## Consequences

The archive can be verified without a registry, signing service, or transparency log. The receiver obtains the public key through an authenticated channel. The smoke check uses an isolated key and verifies that changes to the archive and its manifest are both rejected.
