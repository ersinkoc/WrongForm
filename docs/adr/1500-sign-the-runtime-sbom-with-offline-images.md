# ADR 1500 — Sign the runtime SBOM with offline images

Status: Accepted

## Context

An offline image signature authenticates the Docker archive. Separately
distributed dependency inventories can be confused with those of another build.

## Decision

Accept an optional CycloneDX runtime inventory when packaging the two images.
Copy it into the private staging directory and sign one ordered SHA-256
manifest covering the archive and inventory under fixed filenames. Explicit
release verification requires the inventory. Generic offline verification
continues to accept the original archive-only format.

## Consequences

Verification identifies the exact distributed inventory bytes. The release
operator selects images and the inventory from the same candidate. CI exercises
the new format with the inventory and images produced from its own checkout.
