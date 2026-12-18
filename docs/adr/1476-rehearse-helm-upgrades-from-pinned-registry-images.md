# ADR 1476 — Rehearse Helm upgrades from pinned registry images

Status: Accepted

## Context

The release checklist identifies the upgrade images by registry digest. The Kind rehearsal imports a Docker archive into an offline cluster and currently uses its input references directly in the pod specifications.

## Decision

Validate each digest reference against Docker's local repository digests. Stage the verified image IDs under run-specific local tags that survive archive import. Record the input references and local tags with the pod identities, migration results and application data checks. Keep tagged inputs available for development rehearsals.

## Consequences

Operators can pull pinned release images before rehearsing an upgrade. Kind uses the packaged images without contacting a registry. Local baseline and candidate images can demonstrate the procedure using a disposable registry.
