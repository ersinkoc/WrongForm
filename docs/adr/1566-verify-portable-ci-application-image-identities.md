# ADR 1566 — Verify portable CI application image identities

Status: Accepted

## Context

Docker can report the configuration digest as an image ID on one
installation and the manifest or index digest on another. An intact CI
application archive can therefore report a different ID after loading
on the machine that runs an upgrade rehearsal.

## Decision

Continue checking the archive checksum, platform, component and revision.
When the prepared and loaded IDs differ, require one to equal the SHA-256
of the named configuration in the archive. Require the other to identify
an archived manifest or index that resolves to that configuration on
Linux AMD64. Verify the descriptor bytes against their digests.

## Consequences

Matching IDs retain the existing fast path. Two unrelated IDs or a
missing or inconsistent descriptor still fail image verification.
