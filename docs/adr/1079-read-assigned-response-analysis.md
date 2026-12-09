# ADR 1079 — Read response analysis from the assigned database

Status: Accepted

## Context

A response analysis preview and the stored recommendations use data from the response's original publication and current revision.

## Decision

Read the response, publication, attachment, and stored analysis on their assigned database. Resolve the current workspace, member permissions, enabled field plugins, and PDF provider on primary. Revalidate the assignment and revision before starting the model or returning a preview.

## Consequences

The response editor displays the same authorized analysis at either placement. A stale revision or placement cannot return a prior preview. Existing rules for sensitive fields and private attachments apply.
