# ADR 1214 — Verify default private document permissions

Status: Accepted

## Context

Reviewers can read documents, while the default editor role can manage templates without the document read permission. Download links also depend on current organization and workspace authorization.

## Decision

Use the default-role regression fixture to verify document lists, metadata, link issuance and download in both organizations. Within each organization, reuse an ordinary signed link issued to the owner to check the current permission of the reader.

## Consequences

The release evidence records the distinction between template management and document reading, and verifies that a signed link still requires an authorized session.
