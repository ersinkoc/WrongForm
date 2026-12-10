# ADR 1277 — Publish verified offline image bundles atomically

Status: Accepted

## Context

Offline signing currently involves several manual commands. A failed
command can leave a partly assembled archive in the destination directory.

## Decision

Use the same packaging command for operators and CI. Save the two local
images to a private staging directory beside the destination. Sign the
digest with the local private key, then verify the archive with the
trusted public key before moving the complete bundle into place. Require
a new destination and keep both keys outside the distributed bundle.

## Consequences

An existing package survives repeated invocations. Failed signing or
verification leaves no package at the requested destination. The archive,
checksum and signature filenames remain compatible with ADR 1276.
