# ADR 1129 — Index ASVS Level 2 release evidence

Status: Accepted

## Context

The security evidence table records selected ASVS checks. The release needs a complete inventory so requirements without a decision remain visible.

## Decision

Use the immutable upstream ASVS 5.0.0 catalogue and include all Level 1 and Level 2 identifiers. Generate the inventory in the evidence document by chapter. Classify each entry as mapped evidence, tracked open or awaiting assessment. Keep the scope of each mapped check in the evidence table. Validate identifier membership and local links when regenerating the inventory.

## Consequences

Reviewers can account for every target requirement and see where a test covers only part of a requirement. Regeneration reads a checksum-pinned local input and has no network dependency.
