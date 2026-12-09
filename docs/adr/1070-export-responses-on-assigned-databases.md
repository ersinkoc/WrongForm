# ADR 1070 — Export responses on assigned databases

Status: Accepted

## Context

An export reads the form's current publication, frozen response selection, and optionally private attachments. Each belongs to the assigned content database.

## Decision

Keep manual export requests, attempts, signed downloads, and completion events on the current content database. Check requester permissions, workspace status, active providers, and placement on primary. Read pinned transform code, response rows, and erasure history at the content location. Guard attempt and output writes by placement. Upload attempt-specific bytes privately and discard an unpublished attempt.

## Consequences

Both shared and assigned export workers apply the same selection and access rules. Existing links remain scoped to the requester and expire according to the stored output date.
