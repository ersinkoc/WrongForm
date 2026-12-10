# ADR 1276 — Bind offline signatures to the loaded image archive

Status: Accepted

## Context

Offline deployment verifies a Cosign signature over a digest file, then
loads `wrongform-images.tar`. A generic checksum manifest can name files
independently of the archive the operator intends to load.

## Decision

Compute the canonical SHA-256 manifest line from `wrongform-images.tar`.
Require the supplied digest file to match that line exactly. Verify the
same computed line against the signature bundle and the trusted local
public key. Use this verifier in operator instructions and CI.

## Consequences

The existing archive, digest and bundle names stay compatible. An
authentic signature over an unrelated filename or digest cannot approve
an archive. The smoke check keeps using a disposable key. Operators
verify and load from a directory they control.
