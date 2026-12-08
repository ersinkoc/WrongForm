# ADR 0995 — Route builder history reads

Status: Accepted

## Context

A builder session opens the current draft and can fetch operations or published versions after loading form metadata. A retained primary copy can contain an earlier revision than the tenant's assigned database.

## Decision

Use the canonical tenant content reader for the editor's draft, operation history, published version list, version detail, and version comparison endpoints. Read each operation batch and its draft revision in the same target snapshot. Check the actor on the primary and enforce the existing workspace permission on the selected form before returning any content.

## Consequences

The saved revision and published versions come from the same database as form metadata. Established history conflict responses, opaque cursors, and access errors apply to the routed reads. The dedicated database guard returns a service-unavailable error when the assigned target cannot be verified.
