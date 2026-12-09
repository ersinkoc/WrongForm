# ADR 1069 — Generate document batches on the assigned database

Status: Accepted

## Context

Document batches combine private PDF outputs from responses in a single form. A tenant move changes the database that owns the responses and document records.

## Decision

Create the batch, member jobs, idempotency record, and queue event in the assigned content transaction. Use primary workspace, requester, plugin, and PDF/A settings. The assigned worker renders each member through the existing PDF worker and publishes the resulting ZIP or PDF in the same assignment. Recheck assignment at preparation and terminal writes, and validate current sources and requester access at archive publication and download.

## Consequences

Retained jobs cannot publish or change status after an assignment change. Existing member ordering, retries, and signed download permissions apply to both database placements.
