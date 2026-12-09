# ADR 1110 — Verify packaged private attachments

Status: Accepted

## Context

The company application flow uploads a PDF, lists its metadata and routes the response to the selected tenant database. An attachment has its own download permission.

## Decision

Open the uploaded fixture PDF through the established SDK path using the selected organization. Check its media type and size. Verify that the grant endpoint returns the same missing-resource response when the other organization is selected.

## Consequences

The packaged test covers the attachment grant and downloaded bytes for both database placements.
