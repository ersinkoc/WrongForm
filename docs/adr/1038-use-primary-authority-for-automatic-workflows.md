# ADR 1038 — Use primary authority for automatic workflows

Status: Accepted

## Context

An automatic workflow may consume a submission event from an assigned database. The assigned database holds the response and publication, while current organization settings and plugin permissions stay on the primary database.

## Decision

Use the primary transaction supplied by the event processor for the workspace status, active plugin inventory, and timezone. Read the event, response, pinned publication, and pinned scripts in the assigned transaction. Decline to start a run when the primary workspace is archived.

## Consequences

Automatic workflow conditions use the same organization settings as manual starts. Replay protection and workflow work requests stay with the assigned content.
