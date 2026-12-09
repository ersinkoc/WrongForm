# ADR 1081 — Extract assigned response attachments

Status: Accepted

## Context

A dedicated database receives the response, its clean attachment, and the original submission event. Model accounting and configuration remain on the primary database.

## Decision

Use the content target's outbox and queue for automatic document extraction. Read the published plan, response and clean attachment on that target. Check placement and workspace on the primary, resolve pinned plugins and the rasterizer there, and read the completed model receipt there. Recheck placement and the source before model calls and before saving.

## Consequences

The suggestion, optional edit of eligible blank fields, and response update event use one transaction on the current content target. A replay, change of source, or stale assignment cannot apply an obsolete suggestion to the response.
