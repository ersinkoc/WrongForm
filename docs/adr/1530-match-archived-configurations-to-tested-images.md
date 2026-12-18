# ADR 1530 — Match archived configurations to tested images

Status: Accepted

## Context

The offline rehearsal records configuration digests extracted from the
signed archive and the IDs of the application and renderer images. The
candidate check compares the IDs with the packaged PDF test. It can
accept different configuration digests in the same report.

## Decision

For each component, check that the archived configuration digest is the
Docker image ID or is referenced by the manifest or index identified by
that ID. For an OCI or Docker manifest or index, retain its original JSON
bytes from the signed archive. Recompute the descriptor digests and follow
their references when emitting and reviewing the Compose rehearsal.

## Consequences

Contradictory archive evidence leaves candidate acceptance open even
when the source revision, CI run, PDF image IDs and SBOM agree.
