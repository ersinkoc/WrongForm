# ADR 1017 — Route managed response edits

Status: Accepted

## Context

Staff who edit a response need the original publication and its pinned contributions. The response and related files or datasets may reside on an assigned database.

## Decision

Open the response and validate against the assigned publication, option datasets and scripts. Resolve workspace access, eligible assignees and encryption keys on the primary. Keep privileged reads in its audit chain. Apply the checked edit, new revision, timeline and domain events in the same assigned transaction.

## Consequences

Status, tags, assignment and value edits update the same record as the inbox. Stale revisions and unauthorized reads preserve the saved response. The encryption key stays on the primary.
