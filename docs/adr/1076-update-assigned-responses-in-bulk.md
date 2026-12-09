# ADR 1076 — Update assigned responses in bulk

Status: Accepted

## Context

The inbox can change status, assignee, and tags for a selection of responses. The selection, publication, and history follow the form's database assignment.

## Decision

Resolve the workspace, current editor, eligible assignee, and plugin catalog on primary. Lock and update matching responses on the assigned database using the published selection rules. Write history and outbox events within that same transaction.

## Consequences

The existing selection limit and all-or-nothing behavior apply to shared and assigned responses. Repeating an unchanged operation leaves no additional history.
